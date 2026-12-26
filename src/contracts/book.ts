import { z } from 'zod'
import { money, ticker, type Quote, type Room } from './contracts'
export const types = [
  'Market',
  'Limit',
  'Stop market',
  'Stop limit',
  'Target',
  'Trailing stop',
  'Bracket',
] as const
export const orderInput = z
  .object({
    key: z.uuid(),
    symbol: ticker,
    side: z.enum(['Buy', 'Sell']),
    type: z.enum(types),
    qty: z.number().int().min(1).max(1000000),
    limit: money.optional(),
    trigger: money.optional(),
    trail: money.optional(),
    stop: money.optional(),
    target: money.optional(),
  })
  .strict()
export type Ticket = z.infer<typeof orderInput>
export interface Order extends Ticket {
  id: string
  status: 'pending' | 'filled' | 'cancelled' | 'rejected'
  time: number
  price?: number
  oco?: string
  activated?: boolean
  reason?: string
  reserve: number
}
export interface Position {
  symbol: string
  qty: number
  basis: number
}
export interface Fill {
  id: string
  symbol: string
  qty: number
  side: Ticket['side']
  price: number
  time: number
  fee: number
  pnl: number
  closed: number
  protected: boolean
  risk?: number | null
  riskPct?: number | null
  ratio?: number | null
  equityBefore?: number
}
export interface Book {
  run: string
  user: string
  initial: number
  realized: number
  fees: number
  orders: Order[]
  trades: Fill[]
  positions: Position[]
  peak: number
  drawdown: number
  equity: [number, number][]
  monitor?: import('./rules').Monitor
  requests?: string[]
  blocked: boolean
}
export function account(run: string, user: string, initial: number): Book {
  return {
    run,
    user,
    initial,
    realized: 0,
    fees: 0,
    orders: [],
    trades: [],
    positions: [],
    peak: initial,
    drawdown: 0,
    equity: [],
    blocked: false,
  }
}
export function fee(r: Room, value: number) {
  const unit = r.region?.currency === 'JPY' ? 100 : 1
  return r.brokerage + unit * Math.round((value * r.bps) / (10000 * unit))
}
export const avg = (p: Position) => p.basis / Math.abs(p.qty)
export function value(b: Book, r: Room, quotes: Quote[]) {
  let unrealized = 0,
    used = 0,
    exposure = 0,
    reserved = 0
  for (const p of b.positions) {
    const price = quotes.find((q) => q.symbol === p.symbol)?.price ?? avg(p)
    unrealized += Math.round(p.qty * price - Math.sign(p.qty) * p.basis)
    used += Math.ceil(p.basis * (p.qty < 0 ? r.margin : 1))
    exposure += Math.abs(p.qty * price)
  }
  for (const o of b.orders) if (o.status === 'pending') reserved += o.reserve
  const pnl = b.realized + unrealized - b.fees,
    equity = b.initial + pnl
  return {
    realized: b.realized - b.fees,
    unrealized,
    pnl,
    equity,
    used,
    exposure,
    reserved,
    available: equity - used - reserved,
  }
}
