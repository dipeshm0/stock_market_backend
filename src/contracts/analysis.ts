import { tradingDate } from './candles'
import { z } from 'zod'
import { hex, type Candle } from './contracts'
export const names = [
  'SMA',
  'EMA',
  'RSI',
  'MACD',
  'Bollinger Bands',
  'VWAP',
  'Volume',
  'ATR',
  'Supertrend',
  'Stochastic',
  'ADX',
  'Pivot Points',
  'Ichimoku Cloud',
  'Parabolic SAR',
  'Donchian',
  'OBV',
  'CCI',
  'Williams %R',
] as const
export type Name = (typeof names)[number]
const period = z.number().int().min(1).max(500)
export const study = z.object({
  id: z.uuid(),
  name: z.enum(names),
  period,
  slow: period,
  signal: period,
  factor: z.number().min(0.001).max(100),
  color: hex,
  width: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  enabled: z.boolean(),
})
export type Study = z.infer<typeof study>
export const oscillators: Name[] = [
  'RSI',
  'MACD',
  'Volume',
  'ATR',
  'Stochastic',
  'ADX',
  'OBV',
  'CCI',
  'Williams %R',
]
export const tools = [
  'Cursor',
  'Trend line',
  'Horizontal',
  'Vertical',
  'Ray',
  'Rectangle',
  'Support zone',
  'Resistance zone',
  'Fibonacci',
  'Long position',
  'Short position',
  'Text',
  'Measure',
  'Freehand',
] as const
export type Tool = (typeof tools)[number]
export const drawing = z.object({
  id: z.uuid(),
  tool: z.enum(tools),
  text: z.string().max(120),
  points: z
    .array(z.object({ time: z.number(), price: z.number() }))
    .min(1)
    .max(500),
})
export type Drawing = z.infer<typeof drawing>
export type Point = Drawing['points'][number]
export function calculate(bars: Candle[], s: Study, zone?: string): number[][] {
  const { period: n, slow, signal, factor: k } = s
  const c = bars.map((x) => x.close / 100),
    h = bars.map((x) => x.high / 100),
    l = bars.map((x) => x.low / 100),
    v = bars.map((x) => x.volume)
  const mid = h.map((a, i) => (a + l[i]) / 2),
    tp = mid.map((a, i) => (2 * a + c[i]) / 3)
  const sum = (a: number[]) => a.reduce((t, x) => t + x, 0)
  const roll = (a: number[], p: number, f: (xs: number[]) => number) =>
    a.map((_, i) => (i < p - 1 ? NaN : f(a.slice(i + 1 - p, i + 1))))
  const sma = (a: number[], p = n) => roll(a, p, (x) => sum(x) / p)
  function ema(a: number[], p = n, alpha = 2 / (p + 1)) {
    let m = NaN,
      total = 0,
      count = 0
    return a.map((x) => {
      if (!Number.isFinite(x)) return NaN
      if (count < p) {
        total += x
        if (++count === p) m = total / p
      } else m += alpha * (x - m)
      return m
    })
  }
  const wilder = (a: number[]) => ema(a, n, 1 / n)
  const high = (p = n) => roll(h, p, (x) => Math.max(...x)),
    low = (p = n) => roll(l, p, (x) => Math.min(...x))
  const tr = () =>
    h.map((x, i) =>
      i ? Math.max(x - l[i], Math.abs(x - c[i - 1]), Math.abs(l[i] - c[i - 1])) : x - l[i]
    )
  const diff = (a: number[], b: number[]) => a.map((x, i) => x - b[i])
  switch (s.name) {
    case 'SMA':
      return [sma(c)]
    case 'EMA':
      return [ema(c)]
    case 'RSI': {
      const d = c.map((x, i) => x - c[i - 1]),
        up = wilder(d.map((x) => Math.max(x, 0))),
        down = wilder(d.map((x) => Math.max(-x, 0)))
      return [up.map((x, i) => (x + down[i] === 0 ? 50 : (100 * x) / (x + down[i])))]
    }
    case 'MACD': {
      const line = diff(ema(c), ema(c, slow)),
        sig = ema(line, signal)
      return [line, sig, diff(line, sig)]
    }
    case 'Bollinger Bands': {
      const m = sma(c),
        dev = roll(c, n, (x) => {
          const mu = sum(x) / n
          return Math.sqrt(sum(x.map((v) => (v - mu) ** 2)) / n) * k
        })
      return [m, m.map((x, i) => x + dev[i]), diff(m, dev)]
    }
    case 'VWAP': {
      let day = '',
        total = 0,
        vol = 0
      return [
        tp.map((x, i) => {
          const d = tradingDate(bars[i], zone)
          if (d !== day) total = vol = 0
          day = d
          total += x * v[i]
          vol += v[i]
          return total / vol
        }),
      ]
    }
    case 'Volume':
      return [v, sma(v)]
    case 'ATR':
      return [wilder(tr())]
    case 'Supertrend': {
      const atr = wilder(tr())
      let top = Infinity,
        base = -Infinity,
        up = true
      return [
        mid.map((x, i) => {
          if (!Number.isFinite(atr[i])) return NaN
          const a = x + k * atr[i],
            b = x - k * atr[i]
          top = c[i - 1] > top ? a : Math.min(top, a)
          base = c[i - 1] < base ? b : Math.max(base, b)
          if (c[i] > top) up = true
          else if (c[i] < base) up = false
          return up ? base : top
        }),
      ]
    }
    case 'Stochastic':
    case 'Williams %R': {
      const hi = high(),
        lo = low(),
        line = c.map((x, i) => (hi[i] === lo[i] ? 50 : (100 * (x - lo[i])) / (hi[i] - lo[i])))
      return s.name === 'Stochastic' ? [line, sma(line, signal)] : [line.map((x) => x - 100)]
    }
    case 'ADX': {
      const plus = h.map((x, i) => x - h[i - 1]),
        minus = l.map((x, i) => l[i - 1] - x)
      const directional = (a: number[], b: number[]) =>
        wilder(a.map((x, i) => (i ? (x > 0 && x > b[i] ? x : 0) : NaN)))
      const pos = directional(plus, minus),
        neg = directional(minus, plus)
      return [
        wilder(pos.map((x, i) => (x + neg[i] === 0 ? 0 : (100 * Math.abs(x - neg[i])) / (x + neg[i])))),
      ]
    }
    case 'Pivot Points': {
      const pivot = tp.map((_, i) => tp[i - n] ?? NaN)
      return [pivot, pivot.map((p, i) => 2 * p - l[i - n]), pivot.map((p, i) => 2 * p - h[i - n])]
    }
    case 'Ichimoku Cloud': {
      const midpoint = (p: number) => {
        const a = high(p),
          b = low(p)
        return a.map((x, i) => (x + b[i]) / 2)
      }
      const a = midpoint(n),
        b = midpoint(slow),
        span = midpoint(signal)
      return [
        a,
        b,
        a.map((_, i) => (a[i - slow] + b[i - slow]) / 2),
        span.map((_, i) => span[i - slow] ?? NaN),
      ]
    }
    case 'Parabolic SAR': {
      let sar = l[0],
        ep = h[0],
        af = k,
        up = true
      return [
        c.map((_, i) => {
          if (!i) return sar
          sar += af * (ep - sar)
          const j = Math.max(0, i - 2)
          sar = up ? Math.min(sar, l[i - 1], l[j]) : Math.max(sar, h[i - 1], h[j])
          if (up ? l[i] < sar : h[i] > sar) {
            up = !up
            sar = ep
            ep = up ? h[i] : l[i]
            af = k
          } else if (up ? h[i] > ep : l[i] < ep) {
            ep = up ? h[i] : l[i]
            af = Math.min(0.2, af + k)
          }
          return sar
        }),
      ]
    }
    case 'Donchian': {
      const a = high(),
        b = low()
      return [a, b, a.map((x, i) => (x + b[i]) / 2)]
    }
    case 'OBV': {
      let total = 0
      return [v.map((x, i) => (total += i ? Math.sign(c[i] - c[i - 1]) * x : x))]
    }
    case 'CCI':
      return [
        roll(tp, n, (x) => {
          const m = sum(x) / n,
            d = sum(x.map((y) => Math.abs(y - m))) / n
          return d ? (x[n - 1] - m) / (0.015 * d) : 0
        }),
      ]
  }
}
