import { z } from 'zod'
import { rules, standard } from './rules'
import { names } from './analysis'
import { scenario, type Kind } from './scenario'
import { ticker, money, type Room } from './contracts'
import { types, type Book } from './book'
import { currencies } from './region'
import type { Summary } from './metrics'
export const templates: Record<string, Kind> = {
  'Beginner Trading Test': 'Normal market',
  'Risk Management Challenge': 'High volatility',
  'Bull Market Trading': 'Strong bull',
  'Bear Market Trading': 'Strong bear',
  'Market Crash Survival': 'Market crash',
  'Breakout Trading': 'Breakout',
  'Fake Breakout Recognition': 'Fake breakout',
  'Sideways Market Trading': 'Sideways',
  'High Volatility Challenge': 'High volatility',
  'Trend Reversal Challenge': 'Trend reversal',
  'Capital Protection Challenge': 'Strong bear',
}
export const weights = { risk: 25, stops: 20, capital: 15, reward: 15, discipline: 15, profit: 10 }
export const criteria = {
  risk: 'Risk management',
  stops: 'Stop-loss discipline',
  capital: 'Capital preservation',
  reward: 'Reward / risk',
  discipline: 'Trading discipline',
  profit: 'Profitability',
}
export type Marks = typeof weights
const points = z.int().min(0).max(100)
export const configuration = z
  .object({
    title: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1200).default(''),
    instructions: z.string().trim().min(1).max(4000),
    students: z.array(z.uuid()).max(500).default([]),
    duration: z.int().min(1).max(720),
    scheduled: z.iso.datetime().nullable().default(null),
    capital: money,
    currency: z.enum(currencies),
    symbols: z.array(ticker).min(1).max(50),
    scenario: scenario.omit({ start: true, end: true }).strict(),
    hidden: z.boolean().default(true),
    difficulty: z.enum(['Beginner', 'Intermediate', 'Advanced']).default('Intermediate'),
    maxTrades: z.int().min(1).max(500).default(10),
    rules,
    orderTypes: z.array(z.enum(types)).min(1).max(types.length),
    indicators: z.array(z.enum(names)).max(names.length),
    short: z.boolean().default(true),
    pass: points.default(70),
    maxAttempts: z.int().min(1).max(10).default(1),
    minTrades: z.int().min(1).max(500).default(1),
    autoSubmit: z.boolean().default(true),
    square: z.boolean().default(true),
    visibility: z.enum(['Published', 'Immediate', 'Staff only']).default('Published'),
    weights: z
      .object({
        risk: points,
        stops: points,
        capital: points,
        reward: points,
        discipline: points,
        profit: points,
      })
      .strict()
      .refine((w) => Object.values(w).reduce((a, b) => a + b, 0) === 100, 'Marks must total 100'),
  })
  .strict()
  .refine((c) => c.minTrades <= c.maxTrades, 'Participation exceeds the trade limit')
  .refine((c) => c.currency !== 'JPY' || c.capital % 100 === 0, 'Enter whole yen')
  .refine(
    (c) => c.scenario.symbol === '*' || c.symbols.includes(c.scenario.symbol),
    'Scenario stock must be selected'
  )
  .refine(
    (c) =>
      [c.students, c.symbols, c.orderTypes, c.indicators].every(
        (a) => new Set<string>(a).size === a.length
      ),
    'Duplicate selections'
  )
export type Config = z.infer<typeof configuration>
export function template(title: string, room: Room): Config {
  const beginner = title === 'Beginner Trading Test',
    strict = title === 'Risk Management Challenge' || title === 'Capital Protection Challenge'
  const policy = room.rules ?? standard
  return configuration.parse({
    title,
    capital: room.capital,
    currency: room.region?.currency ?? 'INR',
    symbols: room.symbols,
    scenario: { kind: templates[title] },
    duration: 30,
    instructions:
      'Trade the assigned instruments. Plan each entry and its protective exits before placing the order.',
    difficulty: beginner ? 'Beginner' : 'Intermediate',
    orderTypes: [...types],
    indicators: [...names],
    short: room.short,
    weights,
    rules: {
      ...policy,
      mandatoryStop: strict || policy.mandatoryStop,
      lossPct: strict ? 3 : policy.lossPct,
      drawdownPct: strict ? 5 : policy.drawdownPct,
      actions: {
        ...policy.actions,
        'Position count': 'Reject',
        'Excess risk': 'Reject',
        Drawdown: 'Reject',
        'Session loss': 'Reject',
      },
    },
  })
}
export type Status =
  'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'RESULTS_PUBLISHED' | 'ARCHIVED'
export type Score = {
  awarded: Marks
  deducted: Marks
  total: number
  outcome: 'Pass' | 'Fail' | 'Insufficient activity'
  completed: number
  deductions: string[]
}
export type Attempt = {
  _id: string
  exam: string
  user: string
  number: number
  state: 'Trading' | 'Sealed' | 'Submitted'
  started: string
  finished?: string
  step: number
  feedback?: string
  override?: { marks: number; reason: string }
  score?: Score
  summary?: Summary
}
export type ExamView = Omit<Config, 'scenario' | 'students'> & {
  scenario?: Config['scenario']
  students?: string[]
  id: string
  status: Status
  server: number
  remaining: number
  attempts: Attempt[]
  published: boolean
  market?: Room
  visibleKind?: Kind
}
export type Participant = Attempt & {
  name: string
  online: boolean
  open: number
  entries: number
  violations: number
  summary: Summary
  score: Score
  book?: Book
}
