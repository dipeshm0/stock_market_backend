import { randomUUID } from 'node:crypto'
import { avg, value, type Book, type Order, type Ticket } from './contracts/book'
import { standard, type Category, type Flag, type Monitor } from './contracts/rules'
import { civil, india } from './contracts/region'
import { coverage, plan } from './risk'
import { quotes, type State } from './market'
import { check } from './security'

const advice: Record<Category, [string, string]> = {
  'Missing stop': [
    'Some shares have no protective stop.',
    'Check the stop side, trigger and remaining quantity.',
  ],
  'Excess risk': [
    'The planned loss exceeds the configured equity allowance.',
    'Recalculate quantity using the permitted risk and stop distance.',
  ],
  Overtrading: [
    'Entry or round-trip frequency passed a classroom threshold.',
    'Review the plan before the next simulated entry.',
  ],
  'Re-entry after loss': [
    'An entry followed a losing close with little delay, repetition or higher risk.',
    'Compare the new plan with the previous risk budget.',
  ],
  'Low reward': [
    'Planned reward per unit of risk is below the minimum.',
    'Compare both exit distances before submitting.',
  ],
  'Incomplete plan': [
    'There is insufficient information to calculate a valid reward / risk ratio.',
    'Record both a protective stop and a target.',
  ],
  'Stop change': [
    'Protective orders were removed, widened or repeatedly replaced.',
    'Review how the change affects maximum planned loss.',
  ],
  Momentum: [
    'The entry followed an unusually fast move in the same direction.',
    'Compare recent candles and volume with your entry criteria.',
  ],
  'Averaging down': [
    'Size increased while the existing holding was losing.',
    'Compare the combined planned loss before and after adding.',
  ],
  'Stock exposure': [
    'One symbol uses more than its allocation.',
    'Check the allocation as a percentage of equity.',
  ],
  'Total exposure': [
    'Gross exposure exceeds the portfolio limit.',
    'Review the total value of all positions.',
  ],
  'Combined risk': [
    'Combined planned loss exceeds the shared allowance.',
    'Check all protective exits together.',
  ],
  'Position count': [
    'This entry exceeds the position limit.',
    'Count simultaneous positions before opening another.',
  ],
  Margin: [
    'This order requires more available capital.',
    'Review reserved funds, fees and required margin.',
  ],
  'Daily loss': [
    'The simulated day loss limit was reached.',
    'Review realised and open losses for the day.',
  ],
  'Session loss': [
    'Session equity fell to the configured limit.',
    'Review losses against starting capital.',
  ],
  Drawdown: [
    'Equity dropped too far from its peak.',
    'Review the equity curve and exposure at the peak.',
  ],
  'Loss streak': [
    'Several consecutive closing fills realised losses.',
    'Review the sequence of losing exits.',
  ],
  'Trade limit': ['The session entry allowance is exhausted.', 'Check the remaining entry allowance.'],
}
const queue = new WeakMap<Book, Flag[]>()
export const findings = (book: Book) => queue.get(book) ?? []
export function monitor(b: Book, s: State): Monitor {
  return (b.monitor ??= {
    day: civil(s.open * 1000, s.room.region?.zone ?? india.zone),
    start: b.initial,
    dayRealized: 0,
    dailyEntries: 0,
    entries: 0,
    stops: 0,
    riskSum: 0,
    known: 0,
    safe: 0,
    reward: 0,
    exposure: 0,
    combined: 0,
    streak: 0,
    closes: [],
    until: 0,
    failed: false,
    recent: [],
    active: [],
    changes: {},
    violations: [],
  })
}
type Source = { symbol?: string; id?: string; key?: string }
function flag(
  b: Book,
  s: State,
  category: Category,
  actual: Flag['actual'],
  threshold: Flag['threshold'],
  o: Source = {},
  extra: Flag['evidence'] = {},
  description?: string,
  continuous = false
) {
  const r = s.room.rules ?? standard,
    m = monitor(b, s),
    key = category + ':' + (o.symbol ?? '')
  const action =
    category === 'Trade limit' || (category === 'Missing stop' && r.mandatoryStop)
      ? 'Reject'
      : (r.actions[category] ?? 'Warn')
  if (continuous && m.active.includes(key)) return action
  if (continuous) m.active.push(key)
  const [explanation, suggestion] = advice[category]
  const severity =
    category === 'Incomplete plan'
      ? 'INFO'
      : ['Momentum', 'Averaging down'].includes(category)
        ? 'LOW'
        : ['Overtrading', 'Low reward', 'Re-entry after loss', 'Stop change'].includes(category)
          ? 'MEDIUM'
          : 'HIGH'
  const f: Flag = {
    _id: randomUUID(),
    user: b.user,
    room: s.room._id,
    run: b.run,
    exam: s.exam,
    attempt: s.exam ? b.run : undefined,
    order: o.id ?? o.key,
    symbol: o.symbol,
    category,
    action,
    severity,
    actual,
    threshold,
    expected: category + ' · ' + threshold,
    description: description ?? explanation,
    explanation,
    suggestion,
    time: s.now,
    real: new Date().toISOString(),
    review: 'Open',
    feedback: '',
    evidence: extra,
    region: s.room.region,
  }
  queue.set(b, [...findings(b), f])
  m.violations.push({ id: f._id, category, action })
  if (action === 'Fail') m.failed = true
  return action
}
export function invalidStop(b: Book, s: State, t: Ticket, price: number) {
  flag(
    b,
    s,
    'Missing stop',
    t.stop ?? 'Missing',
    price,
    t,
    { entry: price, stop: t.stop ?? null },
    'Invalid protective stop placement. Check the direction of the position.'
  )
}
export function marginWarning(b: Book, s: State, o: Ticket, required: number, available: number) {
  flag(b, s, 'Margin', required, available, o, { required, available })
}
export function entry(b: Book, s: State, o: Order, price: number, n: number, preview = false) {
  const room = s.room,
    r = room.rules ?? standard,
    m = monitor(b, s),
    v = value(b, room, quotes(s)),
    eq = v.equity
  const p = plan(room, o.side, price, n, eq, o.stop, o.target)
  const previous = b.positions.find((x) => x.symbol === o.symbol),
    same = previous && Math.sign(previous.qty) === (o.side === 'Buy' ? 1 : -1)
  const prior = previous ? coverage(b, room, o.symbol).risk : 0
  const tests: {
    category: Category
    actual: Flag['actual']
    limit: Flag['threshold']
    data: Flag['evidence']
    message?: string
  }[] = []
  function add(
    category: Category,
    actual: Flag['actual'],
    limit: Flag['threshold'],
    data: Flag['evidence'] = {},
    message?: string
  ) {
    if (!tests.some((t) => t.category === category))
      tests.push({ category, actual, limit, data, message })
  }
  const allowed = Math.floor((eq * r.riskPct) / 100)
  const details = {
    equity: eq,
    entry: price,
    quantity: n,
    ratio: p.ratio ?? 'Insufficient information',
    stop: o.stop ?? null,
    target: o.target ?? null,
    risk: p.risk,
    allowed,
    excess: p.risk === null ? null : Math.max(0, p.risk - allowed),
  }
  if (!p.risk) add('Missing stop', n, 0, details)
  else if (p.pct === null || p.pct > r.riskPct)
    add('Excess risk', p.pct ?? 'No equity', r.riskPct, details)
  if (p.ratio === null && p.risk && r.minReward) add('Incomplete plan', 'Unknown', r.minReward, details)
  else if (p.ratio !== null && p.ratio < r.minReward) add('Low reward', p.ratio, r.minReward, details)
  const live = s.instruments[o.symbol],
    before = previous ? Math.abs(previous.qty) * live.price : 0
  const gross = (n + (same ? Math.abs(previous.qty) : 0)) * price
  const total = v.exposure - before + gross
  const count = b.positions.length + (previous ? 0 : 1)
  if (count > r.maxPositions) add('Position count', count, r.maxPositions)
  if (gross * 100 > eq * r.stockPct) add('Stock exposure', (100 * gross) / Math.max(1, eq), r.stockPct)
  if (total * 100 > eq * r.exposurePct)
    add('Total exposure', (100 * total) / Math.max(1, eq), r.exposurePct)
  let combined = p.risk
  for (const x of b.positions) {
    if (!same && x.symbol === o.symbol) continue
    const other = coverage(b, room, x.symbol).risk
    combined = combined === null || other === null ? null : combined + other
  }
  if (combined !== null && combined * 100 > r.combinedPct * eq)
    add('Combined risk', (100 * combined) / Math.max(1, eq), r.combinedPct)
  if (same) {
    const unrealized = Math.round((price - avg(previous)) * previous.qty)
    if (unrealized < 0)
      add('Averaging down', n, 'Review additions', {
        original: avg(previous),
        additional: price,
        previousQty: previous.qty,
        additionalQty: n,
        priorRisk: prior,
        updatedRisk: prior === null || p.risk === null ? null : prior + p.risk,
        unrealized,
      })
  }
  const recent = m.recent.filter((t) => t.time > s.now - r.period)
  const repeated = recent.filter((t) => t.symbol === o.symbol).length
  if ((m.closes ?? []).filter((t) => t.time > s.now - r.period).length >= r.roundTrips)
    add('Overtrading', m.closes.length, r.roundTrips, { period: 'Round trips', seconds: r.period })
  if (m.dailyEntries >= r.dailyEntries)
    add('Overtrading', m.dailyEntries + 1, r.dailyEntries, { period: 'Trading day' })
  if (recent.length >= r.entries) add('Overtrading', recent.length + 1, r.entries, { seconds: r.period })
  if (repeated >= r.repeat)
    add('Overtrading', repeated + 1, r.repeat, { symbol: o.symbol, seconds: r.period })
  const loss = m.lastLoss
  if (loss) {
    const elapsed = s.now - loss.time,
      raised = loss.risk != null && p.risk != null && p.risk > loss.risk * r.riskMultiple
    if (
      elapsed <= r.rapid ||
      (m.streak >= 2 && raised) ||
      (elapsed <= r.period &&
        ((loss.symbol === o.symbol && repeated >= 2) || recent.length > 2 * Math.max(1, loss.frequency)))
    )
      add(
        'Re-entry after loss',
        elapsed,
        r.rapid,
        { previousRisk: loss.risk, risk: p.risk, streak: m.streak },
        raised && elapsed <= r.rapid
          ? 'Possible revenge trading pattern. Position risk increased immediately following a loss.'
          : 'Possible re-entry pattern after loss. Review the timing and size.'
      )
  }
  const candles = s.recent?.[o.symbol]?.slice(-r.candles) ?? []
  if (candles.length === r.candles) {
    const movement = 100 * (live.price / candles[0].open - 1) * (o.side === 'Buy' ? 1 : -1)
    const mean = candles.reduce((n, c) => n + c.volume, 0) / candles.length
    const spike = candles.at(-1)!.volume / Math.max(1, mean)
    const meanPrice = candles.reduce((sum, c) => sum + c.close, 0) / candles.length
    const distance = 100 * (live.price / meanPrice - 1) * (o.side === 'Buy' ? 1 : -1)
    const atr =
      candles.reduce((sum, c, i) => {
        const prev = candles[i - 1]?.close ?? c.open
        return sum + Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev))
      }, 0) / candles.length
    const multiple = atr > 0 ? Math.abs(live.price - candles[0].open) / atr : 0
    const relative = r.atrMultiple > 0 && multiple >= r.atrMultiple
    const stretched = r.averagePct > 0 && distance >= r.averagePct
    if (
      movement > 0 &&
      (relative ||
        stretched ||
        movement >= r.movePct ||
        (movement >= r.movePct / 2 && spike >= r.volumeMultiple))
    )
      add(
        'Momentum',
        relative ? multiple : stretched ? distance : movement,
        relative ? r.atrMultiple : stretched ? r.averagePct : r.movePct,
        {
          volumeMultiple: spike,
          candles: r.candles,
          movePct: movement,
          atrMultiple: multiple,
          distancePct: distance,
        },
        'Possible momentum-chasing pattern. Review the preceding candles.'
      )
  }
  if (s.exam && m.entries >= room.maxTrades) add('Trade limit', m.entries + 1, room.maxTrades)
  const rejected = tests.find(
    (t) =>
      r.actions[t.category] === 'Reject' ||
      t.category === 'Trade limit' ||
      (r.mandatoryStop && t.category === 'Missing stop')
  )
  if (rejected) {
    const { category, actual, limit, data, message } = rejected
    flag(b, s, category, actual, limit, o, data, message)
    check(false, category + ' · order rejected by trading rules', 409)
  }
  if (preview || m.recent.some((t) => t.id === o.id)) return p
  for (const t of tests) flag(b, s, t.category, t.actual, t.limit, o, t.data, t.message)
  m.recent = [...recent, { id: o.id, time: s.now, symbol: o.symbol }]
  m.entries++
  m.dailyEntries++
  if (p.risk !== null) {
    m.stops++
    m.known++
    m.riskSum += p.pct ?? 0
  }
  if (
    p.pct !== null &&
    p.pct <= r.riskPct &&
    !tests.some((t) =>
      ['Position count', 'Combined risk', 'Stock exposure', 'Total exposure'].includes(t.category)
    )
  )
    m.safe++
  if (p.ratio !== null && p.ratio >= r.minReward) m.reward++
  return p
}

export function protection(b: Book, s: State, symbol: string, id: string, prior?: Order, next?: Order) {
  const m = monitor(b, s),
    r = s.room.rules ?? standard,
    p = b.positions.find((p) => p.symbol === symbol)
  if (prior?.trigger && p && p.qty > 0 === (prior.side === 'Sell')) {
    const widened = next?.trigger != null && (prior.trigger - next.trigger) * Math.sign(p.qty) > 0
    const removed = !next?.trigger || next.side !== prior.side || next.symbol !== symbol
    if (widened || removed || next?.trigger === prior.trigger) {
      const times = (m.changes[symbol] = (m.changes[symbol] ?? 0) + 1)
      if (widened || removed || times >= r.stopChanges) {
        const a = flag(
          b,
          s,
          'Stop change',
          next?.trigger ?? 'Removed',
          prior.trigger,
          { symbol, id },
          {
            times,
            previousStop: prior.trigger,
            newStop: next?.trigger ?? null,
            updatedRisk: coverage(b, s.room, symbol).risk,
          }
        )
        check(a !== 'Reject', 'Stop change prohibited', 409)
      }
    }
  }
  const c = coverage(b, s.room, symbol)
  if (
    prior?.trigger &&
    next?.trigger &&
    p &&
    (prior.trigger - next.trigger) * Math.sign(p.qty) > 0 &&
    c.risk != null
  ) {
    const eq = value(b, s.room, quotes(s)).equity
    const pct = (100 * c.risk) / Math.max(1, eq)
    if (pct > r.riskPct) {
      const response = flag(
        b,
        s,
        'Excess risk',
        pct,
        r.riskPct,
        { symbol, id },
        { risk: c.risk, equity: eq, allowed: Math.floor((eq * r.riskPct) / 100) }
      )
      check(response !== 'Reject', 'Updated risk would exceed the limit', 409)
    }
  }
  const key = 'Missing stop:' + symbol
  if (c.missing) {
    if (!m.active.includes(key)) {
      if (!findings(b).some((f) => f.category === 'Missing stop' && f.order === id))
        flag(
          b,
          s,
          'Missing stop',
          c.missing,
          0,
          { symbol, id },
          { unprotected: c.missing },
          undefined,
          true
        )
      else m.active.push(key)
    }
    check(
      !prior || (!r.mandatoryStop && r.actions['Missing stop'] !== 'Reject'),
      'Maintain full stop coverage',
      409
    )
  } else m.active = m.active.filter((x) => x !== key)
  let combined: number | null = 0
  for (const pos of b.positions) {
    const risk = coverage(b, s.room, pos.symbol).risk
    if (risk === null) {
      combined = null
      break
    }
    combined += risk
  }
  m.combined = combined
}
export function track(
  b: Book,
  s: State,
  v: ReturnType<typeof value>,
  closed?: { pnl: number; symbol: string; risk: number | null; id: string; flat: boolean }
) {
  const r = s.room.rules ?? standard,
    m = monitor(b, s)
  if (closed) {
    if (closed.flat)
      m.closes = [
        ...(m.closes ?? []).filter((x) => x.time > s.now - r.period && x.id !== closed.id),
        { time: s.now, id: closed.id },
      ]
    m.streak = closed.pnl < 0 ? m.streak + 1 : 0
    if (closed.pnl < 0)
      m.lastLoss = {
        time: s.now,
        symbol: closed.symbol,
        risk: closed.risk,
        frequency: m.recent.filter((t) => t.time > s.now - r.period).length,
      }
  }
  m.exposure = (v.exposure * 100) / Math.max(1, v.equity)
  const loss = (100 * (m.start - v.equity)) / Math.max(m.start, 1)
  const limits: [Category, number, number][] = [
    ['Daily loss', loss, r.dailyLossPct],
    ['Session loss', (-100 * v.pnl) / Math.max(1, b.initial), r.lossPct],
    ['Drawdown', (100 * (b.peak - v.equity)) / Math.max(1, b.peak), r.drawdownPct],
    ['Loss streak', m.streak, r.lossStreak],
  ]
  for (const [category, n, max] of limits) {
    const key = category + ':'
    if (n < max) {
      if (m.active.includes(key)) m.active = m.active.filter((x) => x !== key)
      continue
    }
    if (m.active.includes(key)) continue
    const action = flag(
      b,
      s,
      category,
      n,
      max,
      {},
      { equity: v.equity, peak: b.peak, realized: v.realized - m.dayRealized, unrealized: v.unrealized },
      undefined,
      true
    )
    if (r.cooldown) m.until = s.now + r.cooldown
    if (r.suspend || action === 'Reject') b.blocked = true
  }
}
