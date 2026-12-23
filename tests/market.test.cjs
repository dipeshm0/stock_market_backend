const { market, advance } = require('../dist/market'),
  { demoStocks } = require('../dist/db')
const { scenario } = require('../dist/contracts/scenario')
const { aggregate, append, point } = require('../dist/contracts/candles')
const setup = () => market('x', { open: '09:15', close: '09:35' }, demoStocks.slice(0, 2), 712)
test('a targeted event leaves the other class and other stock untouched', () => {
  const left = setup(),
    right = setup(),
    reference = setup()
  left.state.events.push({
    ...scenario.parse({ kind: 'Gap up', symbol: 'AURIX', move: 8 }),
    at: left.state.now + 0.25,
  })
  for (const e of [left, right, reference]) for (let i = 0; i < 20; i++) advance(e.state, e.bars)
  expect(left.state.instruments.AURIX.price).toBeGreaterThan(right.state.instruments.AURIX.price * 1.06)
  expect(left.state.instruments.VANTA.price).toBe(right.state.instruments.VANTA.price)
  expect(right.state).toEqual(reference.state)
  expect(right.bars).toEqual(reference.bars)
})
test('live extrema, boundary, volume, and nested OHLC', () => {
  const bars = []
  for (let i = 0; i < 120; i++) append(bars, point(i, 100 + (i % 7), 3), 5, 0)
  expect(bars[0]).toEqual({ time: 0, open: 100, high: 104, low: 100, close: 104, volume: 15 })
  const minutes = aggregate(bars, 60, 0)
  expect(minutes).toEqual(aggregate(aggregate(bars, 15, 0), 60, 0))
  expect(minutes[0]).toMatchObject({ time: 0, open: 100, high: 106, low: 100, close: 103, volume: 180 })
})
test.each([
  ['Strong bull', 5],
  ['Strong bear', -5],
  ['Market crash', -10],
  ['Breakout', 4],
  ['Fake breakout', -1],
])('%s path', (kind, pct) => {
  const { state: s, bars } = setup(),
    q = s.instruments.AURIX,
    p = q.price
  s.events.push({ ...scenario.parse({ kind }), at: s.now + 0.25 })
  advance(s, bars)
  expect(Math.abs(q.price / p - 1)).toBeLessThan(0.01)
  for (let i = 1; i < 1200; i++) advance(s, bars)
  expect(Math.abs(100 * (q.price / p - 1) - pct)).toBeLessThan(0.4)
  expect(s.now - s.open).toBe(300)
  expect(q.price % q.stock.tick).toBe(0)
})
