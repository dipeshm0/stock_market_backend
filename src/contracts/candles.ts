import type { Candle } from './contracts'
export const IST = 19800
export function bucket(time: number, seconds: number, anchor: number) {
  const base = seconds === 86400 ? -IST : anchor
  return Math.floor((time - base) / seconds) * seconds + base
}
export function append(bars: Candle[], point: Candle, seconds: number, anchor: number) {
  const time = bucket(point.time, seconds, anchor)
  const bar = bars.at(-1)
  if (!bar || bar.time < time) {
    bars.push({ ...point, time })
    return
  }
  if (bar.time !== time) throw Error('Out of sequence bar')
  bar.high = Math.max(bar.high, point.high)
  bar.low = Math.min(bar.low, point.low)
  bar.close = point.close
  bar.volume += point.volume
}
export function aggregate(input: Candle[], seconds: number, anchor: number) {
  const out: Candle[] = []
  for (const c of input) append(out, c, seconds, anchor)
  return out
}
export function point(time: number, price: number, volume: number): Candle {
  return { time, open: price, high: price, low: price, close: price, volume }
}
export function exchangeTime(time: number) {
  return new Date((time + IST) * 1000).toISOString().slice(11, 19)
}
export function seconds(clock: string) {
  const [h, m] = clock.split(':').map(Number)
  return h * 3600 + m * 60
}
