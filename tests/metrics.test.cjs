const { account } = require('../dist/contracts/book')
const { metrics } = require('../dist/contracts/metrics')
test('risk score penalizes drawdown, gross win and loss ratios and fee-adjusted return', () => {
  const b = account('r', 'u', 10000)
  b.realized = 200
  b.fees = 50
  b.drawdown = 0.01
  b.trades = [
    { closed: 0, qty: 2, protected: true },
    { closed: 1, qty: 1, pnl: 300 },
    { closed: 1, qty: 1, pnl: -100 },
  ]
  const result = metrics(b, { maxTrades: 10 }, [], 1)
  expect(result).toMatchObject({
    equity: 10150,
    netReturn: 0.015,
    stops: 1,
    profitFactor: 3,
    riskReward: 3,
    winRate: 0.5,
    discipline: 100,
  })
  expect(metrics(b, { maxTrades: 10 }, [], 2).score).toBeLessThan(result.score)
})
