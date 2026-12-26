const { plan, coverage } = require('../dist/risk')
const { rules } = require('../dist/contracts/rules')
const room = { rules: rules.parse({}), brokerage: 0, bps: 0 }
test.each([
  ['Buy', 9500, 11000],
  ['Sell', 10500, 9000],
])('planned %s risk, ratio and fees', (side, stop, target) => {
  expect(plan(room, side, 10000, 500, 10000000, stop, target)).toMatchObject({
    risk: 250000,
    pct: 2.5,
    ratio: 2,
  })
  expect(
    plan(
      { ...room, brokerage: 50, rules: { ...room.rules, slippageBps: 10 } },
      side,
      10000,
      500,
      0,
      stop
    )
  ).toMatchObject({ risk: 255100, pct: null, ratio: null })
  expect(plan(room, side, 10000, 500, 10000000)).toMatchObject({ risk: null, pct: null, ratio: null })
})
test('partial protection never implies zero risk', () => {
  const book = {
    positions: [{ symbol: 'AA', basis: 50000, qty: 5 }],
    orders: [{ symbol: 'AA', side: 'Sell', status: 'pending', qty: 3, trigger: 9000 }],
  }
  expect(coverage(book, room, 'AA')).toEqual({ missing: 2, risk: null })
  book.positions[0] = { symbol: 'AA', basis: 30000, qty: 3 }
  expect(coverage(book, room, 'AA')).toEqual({ missing: 0, risk: 3000 })
})
