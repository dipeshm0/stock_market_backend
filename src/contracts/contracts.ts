import { rules } from './rules'
import { india, clock, regional, instituteMarket, validHours } from './region'
export { clock } from './region'
import { z } from 'zod'
export const roles = ['admin', 'teacher', 'student'] as const
export type Role = (typeof roles)[number]
export const money = z.number().int().min(1).max(1e10)
export const name = z.string().trim().min(2).max(90)
export const email = z.email().max(180).toLowerCase()
export const password = z.string().min(12).max(128)
export const userInput = z.object({ name, email, password, role: z.enum(roles) })
export type User = { _id: string; name: string; email: string; role: Role; active: boolean }
export const hex = z.string().regex(/^#[a-f0-9]{6}$/i)
const image = z
  .string()
  .max(360000)
  .regex(/^data:image\/(png|jpeg|webp);base64,[\w+/]+=*$/)
  .or(z.literal(''))
export const branding = z.object({
  name,
  title: name,
  primary: hex,
  contact: z.string().max(150),
  logo: image,
  favicon: image,
  capital: money,
  region: instituteMarket.optional(),
  drawdownWeight: z.number().min(0).max(10),
})
export type Branding = z.infer<typeof branding>
export const defaults: Branding = {
  name: 'Tickroom Academy',
  title: 'Tickroom',
  primary: '#5788ff',
  contact: '',
  logo: '',
  favicon: '',
  capital: 100000000,
  drawdownWeight: 1,
}
const positive = z.number().positive().max(1000000)
export const ticker = z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/)
export const stockInput = z
  .object({
    symbol: ticker,
    name,
    sector: name,
    initial: money,
    tick: money.max(10000),
    volatility: positive.max(10),
    trend: positive.max(10),
    liquidity: positive.max(100),
    volume: positive.int(),
    spread: positive.int().max(100),
    beta: positive.max(5),
    min: money,
    max: money.max(100000000),
  })
  .refine(
    (s) =>
      s.min >= s.tick &&
      s.initial > s.min &&
      s.initial < s.max &&
      [s.min, s.max, s.initial].every((x) => x % s.tick === 0),
    'Check price bounds and tick alignment'
  )
export type Stock = z.infer<typeof stockInput>
export const classInput = z
  .object({
    rules: rules.optional(),
    region: regional.optional(),
    name,
    teacher: z.uuid(),
    symbols: z
      .array(ticker)
      .min(1)
      .max(50)
      .refine((s) => new Set(s).size === s.length),
    capital: money,
    interval: z.number().int().min(250).max(1000).default(500),
    open: clock.default(india.open),
    close: clock.default(india.close),
    short: z.boolean().default(true),
    margin: z.number().min(0.1).max(1).default(0.5),
    maxQty: positive.int().default(5000),
    maxTrades: positive.int().default(100),
    maxLoss: money.default(10000000),
    brokerage: z.number().int().min(0).max(100000).default(0),
    bps: z.number().int().min(0).max(500).default(1),
    archived: z.boolean().default(false),
  })
  .refine(validHours, 'Check session hours, ordered breaks and whole-yen amounts')
  .refine((c) => c.maxQty >= (c.region?.minQty ?? 1), 'Minimum quantity exceeds maximum')
export type Room = z.infer<typeof classInput> & { _id: string; code: string }
export type Member = { user: string; room: string; blocked: boolean; share: boolean }
export const frames = [5, 15, 30, 60, 180, 300, 900, 1800, 3600, 86400]
export const speeds = [0.5, 1, 2, 5, 10, 30, 60]
export type Candle = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}
export type Quote = {
  symbol: string
  price: number
  bid: number
  ask: number
  volume: number
  depth: number
  prev: number
}
