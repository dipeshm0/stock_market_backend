process.env.NODE_ENV = 'test'
const { grade } = require('../dist/grading')
const { configuration, template } = require('../dist/contracts/exam')
const { elapsed } = require('../dist/examinations')
const config = template('Risk Management Challenge', {
  capital: 10000000,
  symbols: ['AURIX'],
  short: true,
})
const b = {
  trades: [{ id: 'exit', closed: 10 }],
  drawdown: 0,
  monitor: { entries: 1, safe: 1, stops: 1, reward: 1, violations: [] },
}
test('100 points, transparent deductions, no duplicate penalty and zero activity', () => {
  const v = { netReturn: 0.01 }
  expect(grade(config, b, v).total).toBe(100)
  const penalty = { action: 'Deduct', id: 'one' }
  const book = { ...b, monitor: { ...b.monitor, violations: [penalty, penalty] } }
  expect(grade(config, book, v).total).toBe(98)
  expect(grade(config, { ...b, trades: [] }, v)).toMatchObject({
    total: 0,
    outcome: 'Insufficient activity',
  })
  expect(grade(config, { ...b, drawdown: 0.05 }, v).deducted.capital).toBe(15)
  expect(grade(config, { ...b, monitor: { ...b.monitor, failed: true } }, v).outcome).toBe('Fail')
  expect(configuration.safeParse({ ...config, weights: { ...config.weights, risk: 24 } }).success).toBe(
    false
  )
})
test('clock counts real milliseconds and preserves pauses', () => {
  expect(elapsed({ status: 'ACTIVE', since: 100, elapsed: 300 }, 1100)).toBe(1300)
  expect(elapsed({ status: 'PAUSED', since: 100, elapsed: 300 }, 1100)).toBe(300)
})
