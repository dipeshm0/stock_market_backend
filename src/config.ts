import dotenv from 'dotenv'
import { z } from 'zod'

// Automated tests always use their own environment and a temporary replica set.
if (process.env.NODE_ENV !== 'test') dotenv.config({ quiet: true })

const config = z
  .object({
    NODE_ENV: z.enum(['production', 'development', 'test']).default('development'),
    MONGODB_URI: z.string().optional(),
    FRONTEND_URL: z.string().optional(),
    APP_ORIGIN: z.string().optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().optional(),
  })
  .parse(process.env)

export const production = config.NODE_ENV === 'production'
const configured = config.FRONTEND_URL || config.APP_ORIGIN || (production ? '' : 'http://localhost:5173')
export const origins = configured.split(',').map((s) => s.trim())
for (const origin of origins) {
  const url = URL.parse(origin)
  if (
    !url ||
    url.origin !== origin ||
    url.hostname.includes('*') ||
    !(url.protocol === 'https:' || (!production && url.protocol === 'http:'))
  )
    throw Error('Set FRONTEND_URL to exact frontend origins without paths or trailing slashes')
}
if (production && !config.MONGODB_URI?.match(/^mongodb(\+srv)?:\/\//))
  throw Error('Set a production MongoDB URI')

export const env = { ...config, APP_ORIGIN: origins[0] }
export const allowedOrigin = (origin?: string): origin is string =>
  typeof origin === 'string' && origins.includes(origin)
