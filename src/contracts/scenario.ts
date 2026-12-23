import { z } from 'zod'
import { ticker, money, clock } from './contracts'
export const presets = {
  'Normal market': [0, 1],
  'Strong bull': [5, 1.4],
  'Weak bull': [1.4, 0.9],
  'Strong bear': [-5, 1.4],
  'Weak bear': [-1.4, 0.9],
  Sideways: [0, 0.65],
  'High volatility': [0, 3.2],
  'Low volatility': [0, 0.25],
  'Market crash': [-10, 2.2],
  'Market recovery': [8, 1.7],
  Breakout: [4, 1.4],
  'Fake breakout': [-1, 1.2],
  'Gap up': [3, 1],
  'Gap down': [-3, 1],
  'Support bounce': [2, 1],
  'Resistance rejection': [-2, 1],
  'Sudden buying pressure': [3, 2],
  'Sudden selling pressure': [-3, 2],
  'Volume spike': [0, 1.2],
  'Trend reversal': [-3, 1.1],
  'News-driven movement': [3, 2.4],
} as const
export type Kind = keyof typeof presets
export const kinds = Object.keys(presets) as Kind[]
const factor = z.number().min(0.1).max(10)
export const scenario = z.object({
  kind: z.enum(kinds),
  symbol: ticker.or(z.literal('*')).default('*'),
  target: money.optional(),
  move: z.number().min(-90).max(500).optional(),
  duration: z.number().int().min(5).max(86400).default(300),
  strength: factor.default(1),
  volatility: factor.default(1),
  pullback: z.number().min(0).max(10).default(1),
  volume: factor.default(1),
  liquidity: factor.default(1),
  spread: factor.default(1),
  start: clock.optional(),
  end: clock.optional(),
})
export type Scenario = z.infer<typeof scenario>
export type Event = Scenario & { at: number }
export type Status = 'running' | 'paused' | 'ended'
