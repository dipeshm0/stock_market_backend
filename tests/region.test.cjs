const {
  format,
  india,
  currencies,
  wall,
  tradingDay,
  regional,
  preset,
} = require('../dist/contracts/region')
const { market, advance } = require('../dist/market')
const { fee } = require('../dist/contracts/book')
test.each([
  ['INR', '₹10,00,000.00'],
  ['USD', '$1,000,000.00'],
  ['AED', 'AED 1,000,000.00'],
  ['JPY', '¥1,000,000'],
  ['EUR', '€1,000,000.00'],
  ['GBP', '£1,000,000.00'],
])('%s precision and grouping', (currency, expected) => {
  expect(
    format({ ...india, currency, locale: currency === 'INR' ? 'en-IN' : 'en-US' })
      .money(100000000)
      .replace(/\s/g, ' ')
  ).toBe(expected)
})
test('all presets use valid currencies and timezones', () => {
  for (const c of currencies) expect(format({ ...india, currency: c }).money(100)).toBeTruthy()
  expect(regional.safeParse({ ...india, zone: 'Bad/Location' }).success).toBe(false)
  expect(fee({ region: { currency: 'JPY' }, bps: 1, brokerage: 0 }, 600000)).toBe(100)
})
test('NY DST, simulated weekends, breaks and close', () => {
  const m = preset('US').region,
    zone = m.zone
  expect(wall('2026-03-09', '09:30', zone) - wall('2026-03-06', '09:30', zone)).toBe(71 * 3600)
  expect(wall('2026-11-02', '09:30', zone) - wall('2026-10-30', '09:30', zone)).toBe(73 * 3600)
  expect(tradingDay(m, Date.parse('2026-03-08T12:00Z'))).toBe('2026-03-09')
  const { state: s, bars } = market(
    'a',
    { region: { ...m, breaks: [['09:31', '09:32']] }, open: '09:30', close: '09:33' },
    []
  )
  expect(format(m).time(s.now)).toBe('09:30:00')
  s.now += 59.75
  advance(s, bars)
  expect(format(m).time(s.now)).toBe('09:32:00')
  s.now += 59.75
  advance(s, bars)
  expect(s.status).toBe('ended')
})
