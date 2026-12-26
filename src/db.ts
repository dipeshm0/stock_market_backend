import { env } from './config'
export { env, production } from './config'
import mongoose, { Schema, SchemaDefinition } from 'mongoose'
import { randomUUID } from 'node:crypto'
import { mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { User, Branding, Room, Member, Stock, defaults } from './contracts/contracts'
export function table<T extends object>(
  name: string,
  fields: SchemaDefinition,
  unique: string[][] = [],
  ttl = false
) {
  const schema = new Schema<T & { _id: string; createdAt: Date; updatedAt: Date }>(
    { _id: { type: String, default: () => randomUUID() }, ...fields } as unknown as SchemaDefinition<
      T & { _id: string; createdAt: Date; updatedAt: Date }
    >,
    { timestamps: true, versionKey: false, strict: 'throw' }
  )
  for (const keys of unique)
    schema.index(Object.fromEntries(keys.map((k) => [k, 1 as const])), { unique: true })
  if (ttl) schema.index({ expires: 1 }, { expireAfterSeconds: 0 })
  schema.index({ createdAt: -1, _id: 1 })
  return mongoose.model(name, schema)
}
export const Users = table<User & { hash: string; version: number; deletedAt?: Date }>(
  'User',
  {
    name: String,
    email: String,
    role: String,
    hash: String,
    deletedAt: Date,
    version: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  [['email']]
)
export const Sessions = table<{ user: string; expires: Date; version: number; kind: string }>(
  'Session',
  { user: { type: String, index: true }, expires: Date, version: Number, kind: String },
  [],
  true
)
export const Settings = table<Branding>('InstituteSettings', {
  region: Schema.Types.Mixed,
  name: String,
  title: String,
  primary: String,
  contact: String,
  logo: String,
  favicon: String,
  capital: Number,
  drawdownWeight: Number,
})
export const Rooms = table<Room>(
  'Classroom',
  {
    rules: Schema.Types.Mixed,
    region: Schema.Types.Mixed,
    name: String,
    teacher: { type: String, index: true },
    code: String,
    symbols: [String],
    capital: Number,
    interval: Number,
    open: String,
    close: String,
    short: Boolean,
    margin: Number,
    maxQty: Number,
    maxTrades: Number,
    maxLoss: Number,
    brokerage: Number,
    bps: Number,
    archived: Boolean,
  },
  [['code']]
)
export const Members = table<Member>(
  'ClassroomMember',
  {
    user: { type: String, index: true },
    room: String,
    blocked: { type: Boolean, default: false },
    share: { type: Boolean, default: false },
  },
  [['room', 'user']]
)
export const Stocks = table<Stock>(
  'Stock',
  {
    symbol: String,
    name: String,
    sector: String,
    initial: Number,
    tick: Number,
    volatility: Number,
    trend: Number,
    liquidity: Number,
    volume: Number,
    spread: Number,
    beta: Number,
    min: Number,
    max: Number,
  },
  [['symbol']]
)
export const Audit = table<{ actor: string; action: string; subject: string }>('AuditLog', {
  actor: String,
  action: String,
  subject: String,
})
const catalogue = `AURIX|Aurix Motors|Auto
VANTA|Vanta Systems|Technology
KELVO|Kelvo Finance|Finance
ORBIX|Orbix Energy|Energy
NIMBA|Nimba Foods|Consumer
LYNKO|Lynko Networks|Technology
STRIA|Stria Bank|Finance
QUELL|Quell Pharma|Healthcare
FINRO|Finro Steel|Metals
AVORA|Avora Retail|Consumer
ZEPLY|Zeply Logistics|Transport
TORIQ|Toriq Electric|Auto
MIREN|Miren Solar|Energy
SYLON|Sylon Labs|Healthcare
DALVO|Dalvo Ports|Transport
IRVEX|Irvex Mining|Metals
LUMRA|Lumra Homes|Real estate
KRYON|Kryon Cement|Materials
VELIN|Velin Textiles|Consumer
ALTRO|Altro Cloud|Technology`
export const demoStocks: Stock[] = catalogue.split('\n').map((row, i) => {
  const [symbol, name, sector] = row.split('|')
  return {
    symbol,
    name,
    sector,
    initial: 125000 + (i % 2 ? -1 : 1) * i * 5900,
    tick: 5,
    volatility: 1 + (i % 5) * 0.14,
    trend: 1,
    liquidity: 1 + (i % 3),
    volume: 90 + i * 5,
    spread: 2,
    beta: 0.75 + (i % 5) / 10,
    min: 500,
    max: 5000000,
  }
})
let stop: (() => Promise<unknown>) | undefined
export async function connect() {
  let uri = env.MONGODB_URI
  const test = env.NODE_ENV === 'test'
  if (test || !uri) {
    const { MongoMemoryReplSet } =
      require('mongodb-memory-server-core') as typeof import('mongodb-memory-server-core')
    const local = resolve('.local/mongodb/mongod-x64-8.0.16.exe')
    const dbPath = resolve('.local/data')
    if (!test) mkdirSync(dbPath, { recursive: true })
    const db = await MongoMemoryReplSet.create({
      binary: {
        systemBinary: existsSync(local) ? local : undefined,
        version: '8.0.16',
        downloadDir: resolve('.local/mongodb'),
      },
      instanceOpts: test ? [{ launchTimeout: 90000 }] : [{ launchTimeout: 90000, dbPath, port: 27187 }],
      replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' },
    })
    stop = () => db.stop({ doCleanup: test })
    uri = db.getUri(test ? 'tickroom_test' : 'tickroom_local')
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  const hello = await mongoose.connection.db!.admin().command({ hello: 1 })
  if (!hello.setName && hello.msg !== 'isdbgrid') throw Error('A replica set is required')
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()))
}
export async function disconnect() {
  await mongoose.disconnect()
  await stop?.()
}
export async function seed() {
  await Settings.updateOne({ _id: 'institute' }, { $setOnInsert: defaults }, { upsert: true })
  for (const s of demoStocks)
    await Stocks.updateOne({ symbol: s.symbol }, { $setOnInsert: s }, { upsert: true })
}
