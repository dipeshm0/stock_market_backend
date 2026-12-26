import { fee, type Book, type Ticket, avg } from './contracts/book'
import type { Room } from './contracts/contracts'
import { standard } from './contracts/rules'

export function plan(
  room: Room,
  side: Ticket['side'],
  price: number,
  qty: number,
  equity: number,
  stop?: number,
  target?: number
) {
  const rules = room.rules ?? standard,
    sign = side === 'Buy' ? 1 : -1
  const distance = stop == null ? null : sign * (price - stop)
  const reward = target == null ? null : sign * (target - price)
  const charges = rules.includeFees && stop != null ? fee(room, qty * price) + fee(room, qty * stop) : 0
  const unit = room.region?.currency === 'JPY' ? 100 : 1
  const slippage = unit * Math.ceil((price * qty * rules.slippageBps) / (10000 * unit))
  const risk = distance != null && distance > 0 ? Math.round(distance * qty) + charges + slippage : null
  return {
    risk,
    pct: risk !== null && equity > 0 ? (risk * 100) / equity : null,
    ratio: distance !== null && distance > 0 && reward !== null && reward > 0 ? reward / distance : null,
    charges,
    slippage,
  }
}

// Limit protection to the remaining shares. Profitable trailing stops lock in gains.
export function coverage(b: Book, r: Room, symbol: string) {
  const pos = b.positions.find((p) => p.symbol === symbol)
  if (!pos) return { missing: 0, risk: 0 }
  let missing = Math.abs(pos.qty),
    risk = 0
  const long = pos.qty > 0,
    side = long ? 'Sell' : 'Buy'
  for (const order of b.orders) {
    if (
      order.status !== 'pending' ||
      order.symbol !== symbol ||
      order.side !== side ||
      !order.trigger ||
      order.activated
    )
      continue
    const n = Math.min(missing, order.qty)
    const p = plan(r, long ? 'Buy' : 'Sell', avg(pos), n, b.initial, order.trigger)
    risk += p.risk ?? p.charges + p.slippage
    missing -= n
    if (!missing) break
  }
  return { missing, risk: missing ? null : risk }
}
