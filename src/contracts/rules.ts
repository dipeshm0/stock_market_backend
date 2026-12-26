import { z } from 'zod'
export const categories = [
  'Overtrading',
  'Re-entry after loss',
  'Missing stop',
  'Excess risk',
  'Low reward',
  'Incomplete plan',
  'Stop change',
  'Momentum',
  'Averaging down',
  'Stock exposure',
  'Total exposure',
  'Position count',
  'Combined risk',
  'Margin',
  'Daily loss',
  'Session loss',
  'Drawdown',
  'Loss streak',
  'Trade limit',
] as const
export type Category = (typeof categories)[number]
export const actions = ['Warn', 'Deduct', 'Reject', 'Fail'] as const
export type Action = (typeof actions)[number]
export const levels = ['INFO', 'LOW', 'MEDIUM', 'HIGH'] as const
export const reviews = ['Open', 'Reviewed', 'False positive', 'Resolved'] as const
const percent = z.number().positive().max(1000),
  count = z.int().positive().max(10000)
export const rules = z
  .object({
    riskPct: percent.default(1),
    minReward: z.number().min(0).max(100).default(2),
    slippageBps: z.int().min(0).max(500).default(0),
    includeFees: z.boolean().default(true),
    mandatoryStop: z.boolean().default(false),
    maxPositions: count.default(10),
    stockPct: percent.default(30),
    exposurePct: percent.default(100),
    combinedPct: percent.default(5),
    dailyLossPct: percent.default(5),
    lossPct: percent.default(10),
    drawdownPct: percent.default(10),
    lossStreak: count.default(3),
    cooldown: z.int().min(0).max(86400).default(0),
    suspend: z.boolean().default(false),
    period: count.default(900),
    entries: count.default(10),
    dailyEntries: count.default(50),
    repeat: count.default(5),
    rapid: count.default(60),
    riskMultiple: percent.default(2),
    candles: count.max(120).default(12),
    roundTrips: count.default(10),
    atrMultiple: z.number().min(0).max(100).default(0),
    averagePct: z.number().min(0).max(1000).default(0),
    movePct: percent.default(3),
    volumeMultiple: percent.default(3),
    stopChanges: count.default(3),
    actions: z.partialRecord(z.enum(categories), z.enum(actions)).default({}),
  })
  .strict()
export type Rules = z.infer<typeof rules>
export const standard = rules.parse({})
export type Flag = {
  _id: string
  user: string
  room: string
  run: string
  attempt?: string
  exam?: string
  symbol?: string
  order?: string
  category: Category
  severity: (typeof levels)[number]
  description: string
  actual: number | string
  threshold: number | string
  expected: string
  explanation: string
  suggestion: string
  time: number
  real: string
  review: (typeof reviews)[number]
  feedback: string
  action: Action
  evidence: Record<string, number | string | null>
  region?: import('./region').Region
}
export type Monitor = {
  day: string
  start: number
  dayRealized: number
  dailyEntries: number
  entries: number
  stops: number
  riskSum: number
  known: number
  safe: number
  reward: number
  exposure: number
  combined: number | null
  streak: number
  until: number
  failed: boolean
  recent: { id: string; time: number; symbol: string }[]
  lastLoss?: { time: number; symbol: string; risk: number | null; frequency: number }
  closes: { time: number; id: string }[]
  active: string[]
  changes: Record<string, number>
  violations: { id: string; category: Category; action: Action }[]
}
