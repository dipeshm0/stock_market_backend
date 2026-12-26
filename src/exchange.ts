import { entry, monitor, protection, track, marginWarning, invalidStop } from './behaviour'
import { coverage } from './risk'
import { randomUUID } from 'node:crypto'
import { value, fee, type Book, type Ticket, type Order } from './contracts/book'
import { quotes, type State } from './market'
import { check, Failure } from './security'

function estimate(s: State, o: Ticket) {
  const q = s.instruments[o.symbol],
    buy = o.side === 'Buy'
  const impact = Math.floor(o.qty / q.depth) * q.stock.tick
  return buy ? Math.min(q.stock.max, q.ask + impact) : Math.max(q.stock.min, q.bid - impact)
}
function validate(b: Book, s: State, t: Ticket) {
  const q = s.instruments[t.symbol],
    buy = t.side === 'Buy',
    r = s.room
  check(q, 'Unknown stock', 400)
  const a = q.stock
  const price = t.limit ?? t.trigger ?? estimate(s, t)
  for (const px of [t.limit, t.trigger, t.stop, t.target, t.trail])
    if (px != null)
      check(
        px % a.tick === 0 && px <= a.max && (px === t.trail || px >= a.min),
        'Price outside range or off tick',
        400
      )
  check(
    !!t.limit === ['Limit', 'Stop limit', 'Target'].includes(t.type) &&
      !!t.trigger === t.type.startsWith('Stop') &&
      !!t.trail === (t.type === 'Trailing stop'),
    'Check required order prices',
    400
  )
  if (t.stop && (buy ? t.stop >= price : t.stop <= price)) invalidStop(b, s, t, price)
  check(!t.stop || (buy ? t.stop < price : t.stop > price), 'Invalid stop-loss', 400)
  check(!t.target || (buy ? t.target > price : t.target < price), 'Invalid target', 400)
  check(t.type !== 'Bracket' || (t.stop && t.target), 'Bracket requires both exits', 400)
  check(t.qty <= r.maxQty, 'Trading limit reached', 409)
  check(
    b.orders.length < 3000 && b.orders.filter((o) => o.status === 'pending').length < 100,
    'Order limit reached',
    409
  )
  const qty = b.positions.find((p) => p.symbol === t.symbol)?.qty ?? 0
  const opening = Math.max(0, t.qty - Math.max(0, qty * (buy ? -1 : 1)))
  if (opening) canEnter(b, s)
  check(!opening || opening >= (r.region?.minQty ?? 1), 'Below minimum order quantity', 409)
  check(buy || r.short || opening === 0, 'Short selling disabled', 409)
  check(!['Target', 'Trailing stop'].includes(t.type) || !opening, 'Exit requires an open position', 409)
  return opening ? Math.ceil(opening * price * (buy ? 1 : r.margin)) + fee(r, t.qty * price) : 0
}
function canEnter(b: Book, s: State) {
  const m = monitor(b, s)
  check(
    !b.blocked &&
      !m.failed &&
      s.now >= m.until &&
      (!!s.exam || b.trades.length < s.room.maxTrades) &&
      value(b, s.room, quotes(s)).pnl > -s.room.maxLoss,
    'Trading limit reached or cooling down',
    409
  )
}
function fire(o: Order, s: State) {
  const p = s.instruments[o.symbol].price,
    buy = o.side === 'Buy'
  if (o.trail)
    o.trigger = buy
      ? Math.min(o.trigger ?? Infinity, p + o.trail)
      : Math.max(o.trigger ?? 0, p - o.trail)
  if (o.trigger && !o.activated) {
    if (buy ? p < o.trigger : p > o.trigger) return false
    o.activated = true
  }
  return !o.limit || (buy ? estimate(s, o) <= o.limit : estimate(s, o) >= o.limit)
}
export function cancel(b: Book, o: Order) {
  for (const item of b.orders)
    if (item.status === 'pending' && (o === item || (o.oco && o.oco === item.oco)))
      item.status = 'cancelled'
}
function fill(b: Book, s: State, o: Order, forced = false) {
  const r = s.room,
    price = estimate(s, o),
    buy = o.side === 'Buy',
    delta = o.qty * (buy ? 1 : -1)
  const p = b.positions.find((p) => p.symbol === o.symbol) ?? { symbol: o.symbol, basis: 0, qty: 0 }
  const old = p.qty,
    closing = old * delta < 0 ? Math.min(o.qty, Math.abs(old)) : 0,
    opening = o.qty - closing
  const released = closing ? Math.round((p.basis * closing) / Math.abs(old)) : 0
  const pnl = Math.sign(old) * (price * closing - released),
    cost = fee(r, o.qty * price)
  const risk = value(b, r, quotes(s))
  if (o.oco || o.type === 'Target' || o.trail) check(!opening, 'Exit no longer covered', 409)
  let plan: ReturnType<typeof entry> | undefined
  const oldRisk = closing ? coverage(b, r, o.symbol).risk : null
  if (opening && !forced) {
    canEnter(b, s)
    check(buy || r.short, 'Short selling disabled', 409)
    const available = risk.available + o.reserve + Math.floor(released * (old < 0 ? r.margin : 1))
    if (available < Math.ceil(opening * price * (buy ? 1 : r.margin)) + cost)
      marginWarning(b, s, o, Math.ceil(opening * price * (buy ? 1 : r.margin)) + cost, available)
    check(
      available >= Math.ceil(opening * price * (buy ? 1 : r.margin)) + cost,
      'Insufficient available capital',
      409
    )
    check(opening >= (r.region?.minQty ?? 1), 'Below minimum order quantity', 409)
    plan = entry(b, s, o, price, opening)
  }
  o.price = price
  o.status = 'filled'
  b.realized += pnl
  b.fees += cost
  p.basis = p.basis - released + opening * price
  p.qty += delta
  b.positions = b.positions.filter((x) => x.symbol !== o.symbol)
  if (p.qty) b.positions.push(p)
  // A manual partial close consumes the oldest protected lots first.
  let remaining = closing
  if (o.oco) {
    cancel(b, o)
    remaining = 0
  }
  const reduced = new Map<string, number>()
  for (const exit of b.orders) {
    if (exit.status !== 'pending' || exit.symbol !== o.symbol || exit.side !== o.side) continue
    if (exit.oco) {
      const cut = reduced.get(exit.oco) ?? Math.min(remaining, exit.qty)
      if (!reduced.has(exit.oco)) {
        remaining -= cut
        reduced.set(exit.oco, cut)
      }
      if (cut >= exit.qty) exit.status = 'cancelled'
      else exit.qty -= cut
    } else if ((exit.type === 'Target' || exit.trail) && exit.qty > Math.max(0, p.qty * (buy ? -1 : 1)))
      exit.status = 'cancelled'
  }
  if (opening && (o.stop || o.target)) {
    const common = {
      symbol: o.symbol,
      time: s.now,
      side: buy ? ('Sell' as const) : ('Buy' as const),
      qty: opening,
      oco: o.id,
      status: 'pending' as const,
      reserve: 0,
    }
    if (o.stop)
      b.orders.push({
        ...common,
        id: randomUUID(),
        key: randomUUID(),
        type: 'Stop market',
        trigger: o.stop,
      })
    if (o.target)
      b.orders.push({ ...common, id: randomUUID(), key: randomUUID(), type: 'Target', limit: o.target })
  }
  b.trades.push({
    id: o.id,
    time: s.now,
    side: o.side,
    price,
    symbol: o.symbol,
    qty: o.qty,
    fee: cost,
    pnl,
    closed: closing,
    protected: !!plan?.risk,
    risk: plan?.risk,
    riskPct: plan?.pct,
    ratio: plan?.ratio,
    equityBefore: risk.equity,
  })
  protection(b, s, o.symbol, o.id)
  mark(
    b,
    s,
    true,
    closing
      ? { pnl, symbol: o.symbol, risk: oldRisk, id: o.id, flat: closing === Math.abs(old) }
      : undefined
  )
}
export function submit(b: Book, s: State, t: Ticket, forced = false) {
  const prior = b.orders.find((o) => o.key === t.key)
  if (prior) return prior
  check(forced || s.status === 'running', 'Market is not running', 409)
  const reserve = forced ? 0 : validate(b, s, t)
  if (reserve > value(b, s.room, quotes(s)).available)
    marginWarning(b, s, t, reserve, value(b, s.room, quotes(s)).available)
  check(
    !reserve || value(b, s.room, quotes(s)).available >= reserve,
    'Insufficient available capital',
    409
  )
  const o: Order = { ...t, id: randomUUID(), time: s.now, status: 'pending', reserve }
  b.orders.push(o)
  if (fire(o, s)) fill(b, s, o, forced)
  else if (reserve) {
    const pos = b.positions.find((x) => x.symbol === t.symbol)?.qty ?? 0
    entry(
      b,
      s,
      o,
      t.limit ?? t.trigger ?? estimate(s, t),
      t.qty - Math.max(0, pos * (t.side === 'Buy' ? -1 : 1)),
      true
    )
  }
  return o
}
export function mark(b: Book, s: State, record = false, closed?: Parameters<typeof track>[3]) {
  const v = value(b, s.room, quotes(s))
  b.peak = Math.max(b.peak, v.equity)
  b.drawdown = Math.max(b.drawdown, 1 - v.equity / Math.max(1, b.peak))
  track(b, s, v, closed)
  if (record || s.now - (b.equity.at(-1)?.[0] ?? 0) >= 60) b.equity.push([s.now, v.equity])
  return v
}
export function square(b: Book, s: State, symbol?: string) {
  for (const o of b.orders) if (o.status === 'pending' && (!symbol || o.symbol === symbol)) cancel(b, o)
  for (const p of [...b.positions])
    if (!symbol || p.symbol === symbol)
      submit(
        b,
        s,
        {
          symbol: p.symbol,
          key: randomUUID(),
          side: p.qty < 0 ? 'Buy' : 'Sell',
          type: 'Market',
          qty: Math.abs(p.qty),
        },
        true
      )
}
export function match(b: Book, s: State) {
  if (s.status === 'ended') {
    square(b, s)
    return
  }
  if (b.positions.length) {
    const v = mark(b, s)
    if (v.pnl <= -s.room.maxLoss || v.equity <= 0) {
      square(b, s)
      b.blocked = true
      return
    }
  }
  for (const o of b.orders) {
    if (o.status !== 'pending') continue
    const prior = o.trigger
    if (!fire(o, s)) {
      if (o.trail && prior !== o.trigger) protection(b, s, o.symbol, o.id)
      continue
    }
    try {
      fill(b, s, o)
    } catch (err) {
      if (!(err instanceof Failure)) throw err
      o.status = 'rejected'
      o.reason = err.message
    }
  }
}
