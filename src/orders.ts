import { z } from 'zod'
import { orderInput, type Book, type Order } from './contracts/book'
import { money, ticker } from './contracts/contracts'
import { check, Failure } from './security'
import type { State } from './market'
import { cancel, submit, square } from './exchange'
import { findings, monitor, protection } from './behaviour'
import type { Change } from './books'

const request = z
  .object({
    run: z.uuid(),
    key: z.uuid().optional(),
    action: z.enum(['submit', 'modify', 'cancel', 'square', 'protect']),
    trigger: money.optional(),
    ticket: orderInput.optional(),
    id: z.uuid().optional(),
    symbol: ticker.optional(),
  })
  .strict()
export function execute(
  old: Book,
  s: State,
  input: unknown,
  blocked: boolean,
  allowed?: readonly string[]
): Change & { error?: Failure; duplicate?: boolean } {
  const data = request.parse(input),
    { action } = data
  check(data.run === old.run, 'Session has changed', 409)
  const ticket = action === 'submit' || action === 'modify' ? orderInput.parse(data.ticket) : undefined
  const key = ticket?.key ?? data.key
  if (key && (old.requests?.includes(key) || old.orders.some((o) => o.key === key)))
    return { book: old, duplicate: true }
  check(s.status === 'running', 'Market is not running', 409)
  check((!s.exam && action !== 'protect') || key, 'Request key required', 400)
  if (ticket) {
    check(!blocked, 'Trading disabled')
    check(!allowed || allowed.includes(ticket.type), 'Order type disabled')
    check(!!s.instruments[ticket.symbol], 'Unknown stock', 400)
  }
  if (data.symbol) check(!!s.instruments[data.symbol], 'Unknown stock', 400)
  check((old.requests?.length ?? 0) < 5000 || action === 'square', 'Request limit reached', 409)
  const book = structuredClone(old)
  let before: Order | undefined
  try {
    if (action === 'protect') {
      check(!blocked, 'Trading disabled')
      const stop = book.orders.find(
        (o) => o.id === data.id && o.status === 'pending' && o.oco && o.type === 'Stop market'
      )
      check(stop && stop.trigger && !stop.activated, 'Select an active protective stop', 409)
      const q = s.instruments[stop.symbol],
        trigger = money.parse(data.trigger)
      check(
        trigger >= q.stock.min &&
          trigger <= q.stock.max &&
          trigger % q.stock.tick === 0 &&
          (stop.side === 'Sell' ? trigger < q.price : trigger > q.price),
        'Choose a valid protective price on the correct side of the market',
        400
      )
      const previous = { ...stop }
      stop.trigger = trigger
      protection(book, s, stop.symbol, stop.id, previous, stop)
    }
    if (action === 'cancel' || action === 'modify') {
      const o = book.orders.find((o) => o.id === data.id && o.status === 'pending')
      check(o, 'Pending order not found', 404)
      check(action === 'cancel' || !o.oco, 'Cancel linked exits together before replacing', 409)
      before = o.oco
        ? (book.orders.find((x) => x.oco === o.oco && x.trigger && x.status === 'pending') ?? o)
        : o
      cancel(book, o)
    }
    const next = ticket ? submit(book, s, ticket) : undefined
    if (action === 'square') {
      const affected =
        book.positions.some((p) => !data.symbol || p.symbol === data.symbol) ||
        book.orders.some((o) => o.status === 'pending' && (!data.symbol || o.symbol === data.symbol))
      check(affected, 'Nothing to square off', 409)
      square(book, s, data.symbol)
    }
    if (before) protection(book, s, before.symbol, before.id, before, next)
    if (next?.status === 'pending' && next.trigger) protection(book, s, next.symbol, next.id)
  } catch (error) {
    if (!(error instanceof Failure) || !findings(book).length) throw error
    // Preserve evidence of a rejected decision without committing the tentative order or exits.
    const unchanged = structuredClone(old),
      m = monitor(unchanged, s)
    const flags = findings(book)
    for (const f of flags) m.violations.push({ id: f._id, category: f.category, action: f.action })
    if (flags.some((f) => f.action === 'Fail')) m.failed = true
    if (key) (unchanged.requests ??= []).push(key)
    return { old, book: unchanged, error, flags }
  }
  if (
    key &&
    !ticket &&
    (action !== 'square' || old.positions.length || old.orders.some((o) => o.status === 'pending'))
  )
    (book.requests ??= []).push(key)
  return { old, book }
}
