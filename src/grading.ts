import type { Book } from './contracts/book'
import type { Config, Marks, Score } from './contracts/exam'
import type { Summary } from './contracts/metrics'

export function grade(c: Config, b: Book, v: Summary): Score {
  const m = b.monitor,
    w = c.weights,
    n = m?.entries ?? 0
  const completed = new Set(b.trades.filter((t) => t.closed > 0).map((t) => t.id)).size
  const enough = Math.min(completed, n) >= c.minTrades
  const deductions = Array.from(
    new Set(m?.violations.filter((x) => x.action === 'Deduct').map((x) => x.id))
  )
  const fraction = (x = 0) => (n ? x / n : 0)
  const loss = Math.max(0, (-100 * v.netReturn) / c.rules.lossPct)
  const dd = (100 * b.drawdown) / c.rules.drawdownPct
  const points = (max: number, factor: number) =>
    enough ? Math.round(max * Math.min(1, Math.max(0, factor))) : 0
  const awarded: Marks = {
    risk: points(w.risk, fraction(m?.safe)),
    stops: points(w.stops, fraction(m?.stops)),
    capital: points(w.capital, 1 - Math.max(loss, dd)),
    reward: points(w.reward, fraction(m?.reward)),
    discipline: enough ? Math.max(0, w.discipline - 2 * deductions.length) : 0,
    profit: points(w.profit, v.netReturn * 100),
  }
  const deducted = { ...w }
  let total = 0
  for (const k of Object.keys(w) as (keyof Marks)[]) {
    deducted[k] -= awarded[k]
    total += awarded[k]
  }
  return {
    awarded,
    deducted,
    total,
    outcome: !enough ? 'Insufficient activity' : m?.failed || total < c.pass ? 'Fail' : 'Pass',
    completed,
    deductions,
  }
}
