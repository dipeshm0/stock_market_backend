import type { Candle } from './contracts'
import { india } from './region'
// Bars are replaced, not retimed, by the live chart. Reuse date labels across indicator updates.
const dates = new WeakMap<Candle, { zone: string; day: string }>()
const calendars = new Map<string, Intl.DateTimeFormat>()
export function tradingDate(c: Candle, zone: string = india.zone) {
  const found = dates.get(c)
  if (found?.zone === zone) return found.day
  if (!calendars.has(zone)) calendars.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone }))
  const day = calendars.get(zone)!.format(c.time * 1000)
  dates.set(c, { zone, day })
  return day
}
export function bucket(time: number, seconds: number, anchor: number) {
  return Math.floor((time - anchor) / seconds) * seconds + anchor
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
export function aggregate(input: Candle[], seconds: number, anchor: number, zone?: string) {
  const out: Candle[] = []
  let previous = ''
  for (const c of input) {
    if (seconds !== 86400) {
      append(out, c, seconds, anchor)
      continue
    }
    // Use the first observed bar on each civil date, even on 23- and 25-hour days.
    const day = tradingDate(c, zone)
    if (day !== previous) out.push({ ...c })
    else {
      const bar = out.at(-1)!
      bar.high = Math.max(bar.high, c.high)
      bar.low = Math.min(bar.low, c.low)
      bar.close = c.close
      bar.volume += c.volume
    }
    previous = day
  }
  return out
}
export function point(time: number, price: number, volume: number): Candle {
  return { time, open: price, high: price, low: price, close: price, volume }
}
export function seconds(clock: string) {
  const [h, m] = clock.split(':').map(Number)
  return h * 3600 + m * 60
}
