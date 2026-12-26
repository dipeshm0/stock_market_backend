process.env.NODE_ENV = 'test'
const { randomUUID } = require('node:crypto')
const { market } = require('../dist/market')
const { demoStocks } = require('../dist/db')
const { classInput } = require('../dist/contracts/contracts')
const { rules } = require('../dist/contracts/rules')
const { account } = require('../dist/contracts/book')
const { submit, match, mark } = require('../dist/exchange')
const { entry, findings, protection } = require('../dist/behaviour')
const { execute } = require('../dist/orders')
let s, b, q
const order = (over = {}) => ({
  key: randomUUID(),
  symbol: 'AURIX',
  qty: 10,
  side: 'Buy',
  type: 'Market',
  ...over,
})
const send = (over) => submit(b, s, order(over))
const flags = () => findings(b).map((f) => f.category)
function price(n) {
  Object.assign(q, { price: n, ask: n + 5, bid: n - 5, depth: 10000 })
}
beforeEach(() => {
  const room = classInput.parse({
    teacher: randomUUID(),
    name: 'Test',
    symbols: ['AURIX'],
    capital: 1000000,
    open: '09:15',
    close: '09:20',
    bps: 0,
  })
  room.rules = rules.parse({})
  s = market(randomUUID(), room, demoStocks.slice(0, 1), 31).state
  q = s.instruments.AURIX
  price(10000)
  b = account(s.id, randomUUID(), room.capital)
})
test('missing stop deduplicates a continuing coverage gap', () => {
  const o = send()
  protection(b, s, o.symbol, o.id)
  expect(flags()).toEqual(['Missing stop'])
  expect(b.trades[0].risk).toBeNull()
})
test('repeat partial fills count once per order and overtrading counts new decisions', () => {
  s.room.rules.entries = 1
  const o = send({ stop: 9500 })
  entry(b, s, o, 10005, 2)
  expect(b.monitor.entries).toBe(1)
  send({ stop: 9500 })
  expect(flags()).toContain('Overtrading')
})
test('averaging down, exposure, poor reward and planned loss evidence', () => {
  s.room.rules.stockPct = 12
  send({ stop: 8000, target: 10100 })
  price(9600)
  send({ stop: 9000 })
  expect(flags()).toEqual(
    expect.arrayContaining(['Averaging down', 'Low reward', 'Excess risk', 'Stock exposure'])
  )
  expect(findings(b).find((f) => f.category === 'Averaging down').evidence.unrealized).toBeLessThan(0)
})
test('re-entry after a losing close, increased risk', () => {
  send({ stop: 9800 })
  price(9900)
  send({ side: 'Sell' })
  send({ stop: 8000 })
  expect(flags()).toContain('Re-entry after loss')
})
test('momentum uses only recent candles at entry', () => {
  s.recent.AURIX = Array.from({ length: 12 }, () => ({ open: 8000, volume: 100 }))
  send()
  expect(flags()).toContain('Momentum')
})
test('drawdown limit suspends once and square remains available', () => {
  Object.assign(s.room.rules, { drawdownPct: 1, suspend: true })
  send()
  price(8200)
  mark(b, s)
  mark(b, s)
  expect(flags().filter((x) => x === 'Drawdown')).toHaveLength(1)
  expect(() => send()).toThrow('Trading limit')
  send({ side: 'Sell' })
  expect(b.positions).toHaveLength(0)
})
test('widening versus tightening and partial exit', () => {
  send({ stop: 9000 })
  send({ side: 'Sell', qty: 2 })
  const stop = b.orders[1]
  expect(stop.qty).toBe(8)
  protection(b, s, 'AURIX', stop.id, stop, { ...stop, trigger: 9500 })
  expect(flags()).not.toContain('Stop change')
  protection(b, s, 'AURIX', stop.id, stop, { ...stop, trigger: 8500 })
  expect(flags()).toContain('Stop change')
})
test('strict stop cancellation rolls back and pending fills recheck risk', () => {
  s.room.rules.mandatoryStop = true
  send({ stop: 9500 })
  const result = execute(b, s, { run: b.run, action: 'cancel', id: b.orders[1].id }, false)
  expect(result.error).toBeTruthy()
  expect(result.book.orders[1].status).toBe('pending')
  const o = send({ type: 'Limit', limit: 9500, stop: 9300 })
  price(9100)
  match(b, s)
  expect(o.status).toBe('rejected')
})
test('short reward, trailing stop and invalid margin', () => {
  send({ side: 'Sell', stop: 10500, target: 8800 })
  expect(b.trades[0].ratio).toBeGreaterThan(2)
  expect(() => send({ qty: 500 })).toThrow('Insufficient')
  expect(flags()).toContain('Margin')
})

test('adjusting a linked protective stop preserves OCO and enforces planned risk', () => {
  s.room.rules.actions['Excess risk'] = 'Reject'
  send({ stop: 9800, target: 12000 })
  const id = b.orders[1].id
  const revise = (trigger) =>
    execute(b, s, { id, trigger, action: 'protect', run: b.run, key: randomUUID() }, false)
  const tighter = revise(9900)
  expect(tighter.book.orders[1].trigger).toBe(9900)
  expect(findings(tighter.book)).toHaveLength(0)
  const rejected = revise(8000)
  expect(rejected.error).toBeTruthy()
  expect(rejected.book.orders[1].trigger).toBe(9800)
  expect(rejected.flags.map((x) => x.category)).toEqual(['Stop change', 'Excess risk'])
})
test('invalid stops record rejected evidence without changing cash', () => {
  const result = execute(b, s, { action: 'submit', run: b.run, ticket: order({ stop: 10500 }) }, false)
  expect(result.flags[0].description).toMatch(/Invalid/)
  expect(result.book.positions).toEqual([])
})
test('rapid round trips and valid protective trailing stops', () => {
  s.room.rules.roundTrips = 1
  send({ stop: 9500 })
  send({ side: 'Sell' })
  send({ stop: 9500 })
  expect(flags()).toContain('Overtrading')
  send({ type: 'Trailing stop', side: 'Sell', trail: 100 })
  price(10100)
  match(b, s)
  expect(flags()).not.toContain('Stop change')
})
test('ATR, mean distance and configured loss cooldown use simulated time', () => {
  Object.assign(s.room.rules, { atrMultiple: 2, averagePct: 0.3, lossStreak: 1, cooldown: 90 })
  s.recent.AURIX = Array.from({ length: 12 }, () => ({
    open: 9900,
    high: 9910,
    low: 9890,
    close: 9900,
    volume: 200,
  }))
  send({ stop: 9600 })
  expect(flags()).toContain('Momentum')
  price(9800)
  send({ side: 'Sell' })
  expect(() => send()).toThrow(/cooling/)
  s.now += 91
  expect(() => send()).not.toThrow()
})
