import { Schema, type ClientSession } from 'mongoose'
import { findings } from './behaviour'
import type { Flag } from './contracts/rules'
import { table } from './db'
import { type Book, type Order, type Fill } from './contracts/book'
const mixed = Schema.Types.Mixed
export const Mistakes = table<Flag>('TradingMistake', {
  room: { type: String, index: true },
  user: { type: String, index: true },
  run: { type: String, index: true },
  exam: { type: String, index: true },
  attempt: { type: String, index: true },
  order: String,
  symbol: String,
  category: String,
  severity: String,
  description: String,
  action: String,
  actual: mixed,
  threshold: mixed,
  expected: String,
  explanation: String,
  suggestion: String,
  time: Number,
  real: String,
  review: String,
  feedback: String,
  evidence: mixed,
  region: mixed,
})
export async function storeFlags(change: Change, session: ClientSession) {
  const list = change.flags ?? findings(change.book)
  if (list.length) await Mistakes.insertMany(list, { session, ordered: true })
}

const identity = { run: String, user: String }
type Owner = { run: string; user: string }
export const Portfolios = table<Owner & { book: Book; room?: string; exam?: string }>(
  'Portfolio',
  { ...identity, room: { type: String, index: true }, exam: { type: String, index: true }, book: mixed },
  [['run', 'user']]
)
const Orders = table<Owner & { key: string; data: Order }>(
  'Order',
  { ...identity, key: String, data: mixed },
  [['run', 'user', 'key']]
)
export const Trades = table<Owner & { data: Fill }>('Trade', { ...identity, data: mixed })
const Positions = table<Owner & { symbol: string; qty: number; basis: number }>(
  'Position',
  { ...identity, symbol: String, qty: Number, basis: Number },
  [['run', 'user', 'symbol']]
)
const Ledger = table<Owner & { fee: number; realized: number; value: number }>('LedgerEntry', {
  ...identity,
  fee: Number,
  realized: Number,
  value: Number,
})
const Resets = table<Owner & { book: Book }>('PracticeReset', { ...identity, book: mixed })
export type Change = {
  room?: string
  exam?: string
  error?: Error
  flags?: import('./contracts/rules').Flag[]
  book: Book
  old?: Book
  archive?: Book
}
export async function persist(change: Change, session: ClientSession) {
  let { book, old, archive } = change
  await storeFlags(change, session)
  const { run, user } = book,
    owner = { run, user }
  if (archive) {
    await persist({ book: archive, old }, session)
    await Resets.create([{ ...owner, book: archive }], { session })
    old = archive
  }
  await Portfolios.updateOne(
    owner,
    { book, room: change.room, exam: change.exam },
    { session, upsert: true }
  )
  const changed = book.orders.filter((x, i) => JSON.stringify(x) !== JSON.stringify(old?.orders[i]))
  if (changed.length)
    await Orders.bulkWrite(
      changed.map((data) => ({
        updateOne: {
          filter: { _id: data.id },
          update: { $set: { ...owner, data, key: data.key } },
          upsert: true,
        },
      })),
      { session }
    )
  for (const data of book.trades.slice(old?.trades.length ?? 0)) {
    await Trades.create([{ ...owner, _id: data.id, data }], { session })
    await Ledger.create(
      [
        {
          ...owner,
          _id: data.id,
          value: data.price * data.qty * (data.side === 'Buy' ? -1 : 1),
          fee: data.fee,
          realized: data.pnl,
        },
      ],
      { session }
    )
  }
  if (JSON.stringify(book.positions) !== JSON.stringify(old?.positions)) {
    await Positions.deleteMany(owner, { session })
    if (book.positions.length)
      await Positions.insertMany(
        book.positions.map((p) => ({ ...owner, ...p })),
        { session, ordered: true }
      )
  }
}
