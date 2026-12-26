import { randomInt } from 'node:crypto'
import { append, point } from './contracts/candles'
import { india, wall, tradingDay, civil } from './contracts/region'
import { presets, type Event, type Status } from './contracts/scenario'
import type { Room, Candle, Quote, Stock } from './contracts/contracts'

interface Instrument extends Quote {
  stock: Stock
  fair: number
  velocity: number
  trend: number
  vol: number
  support: number
  resistance: number
  until: number
  event?: Event
  anchor: number
}
export interface State {
  id: string
  room: Room
  seed: number
  rng: number
  now: number
  open: number
  close: number
  seq: number
  speed: number
  status: Status
  instruments: Record<string, Instrument>
  exam?: string
  recent?: Bars
  breaks?: number[][]
  events: Event[]
}
export type Bars = Record<string, Candle[]>
function random(s: State) {
  let x = s.rng
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  s.rng = x >>> 0
  return s.rng / 4294967296
}
const noise = (s: State) => (random(s) + random(s) + random(s) - 1.5) * 2
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))
export const quotes = (s: State) =>
  Object.values(s.instruments).map(({ symbol, price, bid, ask, volume, depth, prev }) => ({
    symbol,
    price,
    bid,
    ask,
    volume,
    depth,
    prev,
  }))
export function snapshot(s: State) {
  return {
    id: s.id,
    now: s.now,
    open: s.open,
    close: s.close,
    seq: s.seq,
    speed: s.speed,
    status: s.status,
    quotes: quotes(s),
  }
}
export function market(
  id: string,
  room: Room,
  stocks: Stock[],
  seed = randomInt(1, 2147483647),
  originalOpen?: number
) {
  const m = room.region ?? india,
    day = originalOpen ? civil(originalOpen * 1000, m.zone) : tradingDay(m)
  const open = originalOpen ?? wall(day, room.open, m.zone),
    close = wall(day, room.close, m.zone)
  const warm = wall(tradingDay(m, open * 1000, true), room.open, m.zone)
  const state: State = {
    id,
    room,
    seed,
    rng: seed,
    now: open,
    open,
    close,
    seq: 0,
    speed: 1,
    status: 'running',
    instruments: {},
    recent: {},
    breaks: m.breaks.map((pair) => pair.map((t) => wall(day, t, m.zone))),
    events: [],
  }
  const bars: Bars = {}
  for (const source of stocks) {
    const step = m.tick ?? (m.currency === 'JPY' ? 100 : source.tick)
    const align = (n: number) => Math.max(step, Math.round(n / step) * step)
    const min = align(source.min),
      max = Math.max(min + 2 * step, align(source.max))
    const stock = originalOpen
      ? source
      : {
          ...source,
          tick: step,
          min,
          max,
          initial: clamp(align(source.initial), min + step, max - step),
          volatility: source.volatility * m.volatility,
        }
    const { symbol, initial: p, tick } = stock
    bars[symbol] = []
    state.instruments[symbol] = {
      symbol,
      stock,
      price: p,
      prev: p,
      anchor: p,
      bid: p - tick,
      ask: p + tick,
      volume: 0,
      depth: 1,
      fair: p,
      trend: 0,
      velocity: 0,
      vol: 1,
      support: p * 0.995,
      resistance: p * 1.005,
      until: 0,
    }
  }
  // Run the same stochastic process before the opening bell. Warm-up ticks are two per five seconds.
  for (let t = 0; t < Math.min(22500, close - open); t += 2.5) {
    state.now = warm + t
    tick(state, bars, 2.5)
  }
  for (const q of Object.values(state.instruments)) {
    // Translate the warm-up path so the configured initial price is the opening quote.
    const shift = q.stock.initial - q.price
    for (const c of bars[q.symbol])
      for (const k of ['open', 'high', 'low', 'close'] as const)
        c[k] = clamp(c[k] + shift, q.stock.min, q.stock.max)
    q.price = q.prev = q.stock.initial
    q.fair += shift
    q.bid += shift
    q.ask += shift
    q.until = 0
  }
  state.now = open
  tick(state, bars, 0)
  return { state, bars }
}
function scenarioForce(s: State, q: Instrument, e: Event, dt: number) {
  const [move] = presets[e.kind]
  const u = clamp((s.now - e.at) / e.duration, 0, 1)
  const diff = (e.target ?? q.anchor * (1 + ((e.move ?? move) * e.strength) / 100)) - q.anchor
  if (e.kind.startsWith('Gap')) return u === 0 ? diff : 0
  let path = diff * u
  if (e.kind === 'Breakout') path = (diff * Math.max(0, u - 0.34)) / 0.66
  if (e.kind === 'Fake breakout') path += q.anchor * 0.035 * Math.sin(Math.PI * u) ** 4
  if (['Support bounce', 'Resistance rejection', 'Trend reversal'].includes(e.kind))
    path -= diff * 0.7 * Math.sin(Math.PI * u)
  if (e.kind.startsWith('Sudden') || e.kind === 'News-driven movement') path = diff * (1 - (1 - u) ** 4)
  const pullback = diff * 0.036 * Math.sin(10 * Math.PI * u * e.pullback) * Math.sin(Math.PI * u)
  const remaining = e.duration * (1 - u)
  const target = q.anchor + path + pullback
  return clamp(
    ((target - q.price) * dt) / Math.max(dt, Math.min(6, remaining * 0.26)),
    -q.price * 0.025,
    q.price * 0.025
  )
}
export function tick(s: State, bars: Bars, dt: number) {
  const index = noise(s),
    sectors: Record<string, number> = {}
  for (const q of Object.values(s.instruments)) {
    const a = q.stock,
      p = q.price,
      tick = a.tick
    const sector = sectors[a.sector] ?? (sectors[a.sector] = noise(s))
    if (s.now >= q.until) {
      q.trend = random(s) < 0.33 ? 0 : noise(s) * 0.000038 * a.trend
      q.until = s.now + 30 + random(s) * 230
      q.support = p * 0.994
      q.resistance = p * 1.006
    }
    const e = q.event
    const shock = noise(s) * 0.77 + index * a.beta * 0.32 + sector * 0.48
    q.vol = clamp(
      0.974 * q.vol + 0.026 * (0.28 + 0.82 * Math.abs(shock)) + (random(s) < 0.002 ? 0.42 : 0),
      0.4,
      3.2
    )
    const sigma = 0.00032 * a.volatility * q.vol * (e ? presets[e.kind][1] * e.volatility : 1)
    const force = e ? scenarioForce(s, q, e, dt) : 0
    const bounce = p < q.support ? 0.00008 : p > q.resistance ? -0.00008 : 0
    const breakoutRoll = random(s)
    if (!e && Math.abs(p / q.fair - 1) > 0.012 && breakoutRoll < 0.04) {
      q.trend = Math.sign(p - q.fair) * 0.00012
      q.until = s.now + 22
      q.support = p * 0.99
      q.resistance = p * 1.01
    }
    const drift = e ? 0 : (q.trend + bounce + (q.fair / p - 1) * 0.003 + q.velocity * 0.18) * dt
    const change = (shock * sigma * Math.sqrt(dt) + drift) * p + force
    q.price = clamp(Math.round((p + change) / tick) * tick, a.min, a.max)
    q.velocity = 0.84 * q.velocity + 0.16 * (q.price / p - 1)
    q.fair += (q.price - q.fair) * 0.005
    q.volume = Math.max(
      1,
      Math.round(
        a.volume *
          (0.5 + random(s)) *
          (1 + Math.abs(change / p) * 800) *
          (e?.volume ?? 1) *
          (e?.kind === 'Volume spike' ? 6 : e?.kind === 'Market crash' ? 2 : 1) *
          Math.max(0.25, dt)
      )
    )
    q.depth = Math.max(1, Math.round(a.volume * a.liquidity * (0.6 + random(s)) * (e?.liquidity ?? 1)))
    const spread = Math.max(1, Math.round(a.spread * (e?.spread ?? 1) * Math.max(1, q.vol)))
    q.bid = clamp(q.price - Math.floor(spread / 2) * tick, a.min, a.max - tick)
    q.ask = clamp(q.bid + spread * tick, q.bid + tick, a.max)
    append(bars[a.symbol], point(s.now, q.price, q.volume), 5, s.open)
    if (s.recent) {
      const list = (s.recent[a.symbol] ??= [])
      const bar = bars[a.symbol].at(-1)!
      if (list.at(-1)?.time === bar.time) list[list.length - 1] = bar
      else {
        list.push(bar)
        if (list.length > 120) list.shift()
      }
    }
  }
}
export function advance(s: State, bars: Bars) {
  if (s.now >= s.close) return
  const before = s.now
  s.now += 0.25
  for (const [a, b] of s.breaks ?? []) if (s.now >= a && s.now < b) s.now = b
  if (s.now >= s.close) {
    s.status = 'ended'
    return
  }
  for (const q of Object.values(s.instruments))
    if (q.event && s.now > q.event.at + q.event.duration) {
      q.event = undefined
      q.fair = q.price
      q.until = 0
    }
  for (const e of s.events)
    if (e.at > before && e.at <= s.now)
      for (const q of Object.values(s.instruments))
        if (e.symbol === '*' || e.symbol === q.symbol) {
          q.event = e
          q.anchor = q.price
        }
  tick(s, bars, 0.25)
}
