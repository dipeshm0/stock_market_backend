const { market } = require('../dist/market')
const { demoStocks } = require('../dist/db')
const { classInput } = require('../dist/contracts/contracts')
const { account, value } = require('../dist/contracts/book')
const { submit, match, cancel, square } = require('../dist/exchange')
const { randomUUID } = require('crypto')
const room = classInput.parse({
  name: 'Test',
  teacher: randomUUID(),
  symbols: ['AURIX'],
  capital: 100000000,
  bps: 0,
  open: '09:15',
  close: '09:30',
})
let s, b, q
const place = (extra = {}) =>
  submit(b, s, { key: randomUUID(), type: 'Market', symbol: 'AURIX', side: 'Buy', qty: 10, ...extra })
function price(x) {
  q.price = x
  q.ask = x + 5
  q.bid = x - 5
  q.depth = 1000
}
beforeEach(() => {
  s = market('t', room, demoStocks.slice(0, 1), 11).state
  b = account('t', 'u', room.capital)
  q = s.instruments.AURIX
  price(10000)
})
test('idempotent order, buy, partial exit, short and realized P&L', () => {
  const order = place()
  expect(place({ key: order.key })).toBe(order)
  price(12000)
  place({ side: 'Sell', qty: 3 })
  expect(b.realized).toBe(5970)
  expect(b.positions[0].qty).toBe(7)
  expect(value(b, room, [q]).unrealized).toBe(13965)
  place({ side: 'Sell', qty: 9 })
  expect(b.positions[0].qty).toBe(-2)
  square(b, s)
  expect(b.positions).toHaveLength(0)
})
test.each([
  [9000, 'Stop market'],
  [12000, 'Target'],
])('OCO gap at %i', (px, kind) => {
  place({ type: 'Bracket', stop: 9500, target: 11000 })
  price(px)
  match(b, s)
  expect(b.orders.find((o) => o.type === kind)).toMatchObject({ status: 'filled', price: px - 5 })
  expect(b.orders.filter((o) => o.status === 'cancelled')).toHaveLength(1)
  expect(b.positions).toHaveLength(0)
})
test('limit, reservation, cancellation and insufficient balance', () => {
  const item = place({ type: 'Limit', limit: 9500 })
  expect(value(b, room, [q]).reserved).toBe(95000)
  price(9400)
  match(b, s)
  expect(item.price).toBe(9405)
  const other = place({ type: 'Limit', limit: 9000 })
  cancel(b, other)
  expect(other.status).toBe('cancelled')
  b.initial = 10
  expect(() => place()).toThrow('Insufficient')
})
test('stop-limit remains active after a gap and trailing stops ratchet', () => {
  const order = place({ type: 'Stop limit', trigger: 10500, limit: 10600 })
  price(11000)
  match(b, s)
  expect(order.activated).toBe(true)
  price(10400)
  match(b, s)
  expect(order.price).toBe(10405)
  const stop = place({ side: 'Sell', type: 'Trailing stop', trail: 100 })
  price(10900)
  match(b, s)
  expect(stop.trigger).toBe(10800)
  price(10700)
  match(b, s)
  expect(stop.status).toBe('filled')
})
