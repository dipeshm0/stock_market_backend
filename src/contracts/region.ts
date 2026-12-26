import { z } from 'zod'
export const currencies = [
  'INR',
  'USD',
  'AED',
  'EUR',
  'GBP',
  'AUD',
  'CAD',
  'SGD',
  'MYR',
  'SAR',
  'ZAR',
  'JPY',
  'CHF',
] as const
export const locales = [
  'en-IN',
  'en-US',
  'en-GB',
  'de-DE',
  'fr-FR',
  'en-AU',
  'en-SG',
  'en-CA',
  'en-ZA',
  'de-CH',
] as const
export const zones = [
  ...new Set([
    'Asia/Kolkata',
    'Asia/Dubai',
    'Asia/Singapore',
    'Asia/Kuala_Lumpur',
    'Asia/Riyadh',
    'America/New_York',
    'America/Chicago',
    'Europe/London',
    'Europe/Berlin',
    'Australia/Sydney',
    'Africa/Johannesburg',
    'UTC',
    ...Intl.supportedValuesOf('timeZone'),
  ]),
]
export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export function validZone(zone: string) {
  try {
    return (
      /^[A-Za-z][A-Za-z0-9_+./-]*$/.test(zone) && !!new Intl.DateTimeFormat('en', { timeZone: zone })
    )
  } catch {
    return false
  }
}
export const regional = z
  .object({
    preset: z.enum(['Indian', 'US', 'UAE', 'UK', 'Australian', 'Singapore', 'Custom']),
    country: z.string().trim().min(2).max(80),
    currency: z.enum(currencies),
    zone: z.string().max(80).refine(validZone, 'Choose an IANA timezone'),
    locale: z.enum(locales),
    date: z.enum(['DMY', 'MDY', 'YMD']),
    hour12: z.boolean(),
    weekdays: z
      .array(z.int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((x) => new Set(x).size === x.length),
    breaks: z.array(z.tuple([clock, clock])).max(6),
    tick: z.int().min(1).max(10000).optional(),
    minQty: z.int().min(1).max(1000000),
    volatility: z.number().min(0.1).max(10),
    symbols: z.array(z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/)).max(50),
  })
  .strict()
  .refine((m) => m.currency !== 'JPY' || (m.tick ?? 100) % 100 === 0, 'JPY ticks must be whole yen')
export type Region = z.infer<typeof regional>
export const hours = {
  open: clock,
  close: clock,
  brokerage: z.int().min(0).max(100000),
  bps: z.int().min(0).max(500),
}
export const instituteMarket = regional.safeExtend(hours)
export function validHours(m: {
  region?: Region
  open: string
  close: string
  capital: number
  brokerage: number
}) {
  let last = m.open
  for (const [a, b] of m.region?.breaks ?? []) {
    if (a <= last || b <= a || b >= m.close) return false
    last = b
  }
  return (
    m.open < m.close &&
    (m.region?.currency !== 'JPY' || (m.capital % 100 === 0 && m.brokerage % 100 === 0))
  )
}
export function preset(name: Region['preset']) {
  const [country, currency, zone, locale, open, close] = (
    {
      Indian: ['India', 'INR', 'Asia/Kolkata', 'en-IN', '09:15', '15:30'],
      US: ['United States', 'USD', 'America/New_York', 'en-US', '09:30', '16:00'],
      UAE: ['United Arab Emirates', 'AED', 'Asia/Dubai', 'en-US', '10:00', '15:00'],
      UK: ['United Kingdom', 'GBP', 'Europe/London', 'en-GB', '08:00', '16:30'],
      Australian: ['Australia', 'AUD', 'Australia/Sydney', 'en-AU', '10:00', '16:00'],
      Singapore: ['Singapore', 'SGD', 'Asia/Singapore', 'en-SG', '09:00', '17:00'],
      Custom: ['Custom', 'USD', 'UTC', 'en-US', '09:00', '17:00'],
    } as const
  )[name]
  return {
    capital: name === 'Indian' ? 100000000 : 10000000,
    region: instituteMarket.parse({
      preset: name,
      country,
      currency,
      zone,
      locale,
      open,
      close,
      date: name === 'US' ? 'MDY' : 'DMY',
      hour12: false,
      weekdays: [1, 2, 3, 4, 5],
      breaks: [],
      minQty: 1,
      volatility: 1,
      brokerage: 0,
      bps: 1,
      symbols: [],
      tick: name === 'Indian' ? undefined : 1,
    }),
  }
}
export const india = preset('Indian').region
export function profile(m: Region): Region {
  return regional.parse(
    Object.fromEntries(Object.keys(regional.shape).map((k) => [k, m[k as keyof Region]]))
  )
}
export const digits = (m: Region = india) => (m.currency === 'JPY' ? 0 : 2)
const formats = new Map<string, ReturnType<typeof createFormat>>()
export function format(m: Region = india) {
  const key = [m.currency, m.locale, m.zone, m.date, m.hour12].join('|')
  if (!formats.has(key)) {
    if (formats.size >= 100) formats.clear()
    formats.set(key, createFormat(m))
  }
  return formats.get(key)!
}
function createFormat(m: Region) {
  const nf = new Intl.NumberFormat(m.locale, { style: 'currency', currency: m.currency })
  const time = (seconds: boolean) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: m.zone,
      hourCycle: m.hour12 ? 'h12' : 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: seconds ? '2-digit' : undefined,
    })
  const full = time(true),
    short = time(false)
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: m.zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  function date(d: Date) {
    const [y, mo, a] = isoDay(day, d).split('-')
    return m.date === 'YMD'
      ? [y, mo, a].join('-')
      : (m.date === 'MDY' ? [mo, a, y] : [a, mo, y]).join('/')
  }
  return {
    money: (n: number) => nf.format(n / 100),
    price: (n: number) => (n / 100).toFixed(digits(m)),
    date,
    time: (s: number, seconds = true) => (seconds ? full : short).format(s * 1000),
    stamp: (d: string | number | Date) => date(new Date(d)) + ' · ' + full.format(new Date(d)),
  }
}
function isoDay(df: Intl.DateTimeFormat, d: Date) {
  const parts = Object.fromEntries(df.formatToParts(d).map((p) => [p.type, p.value]))
  return [parts.year, parts.month, parts.day].join('-')
}
// ISO civil date for a real UTC instant in the exchange's time zone.
export function civil(ms: number, zone: string) {
  return isoDay(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }),
    new Date(ms)
  )
}
export function wall(day: string, hhmm: string, zone: string) {
  const target = Date.parse(day + 'T' + hhmm + ':00Z')
  const df = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    dateStyle: 'short',
    timeStyle: 'medium',
  })
  let t = target
  for (let i = 0; i < 4; i++) {
    const delta = target - Date.parse(df.format(t).replace(' ', 'T') + 'Z')
    if (!delta) return t / 1000
    t += delta
  }
  throw Error('Local time does not exist on this date')
}
export function tradingDay(m: Region = india, ms = Date.now(), previous = false) {
  let t = Date.parse(civil(ms, m.zone) + 'T00:00Z') - (previous ? 86400000 : 0)
  while (!m.weekdays.includes(new Date(t).getUTCDay())) t += previous ? -86400000 : 86400000
  return new Date(t).toISOString().slice(0, 10)
}
