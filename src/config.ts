import './loadEnv'
import { z } from 'zod'

const config = z
  .object({
    NODE_ENV: z.enum(['production', 'development', 'test']).default('development'),
    MONGODB_URI: z.string().optional(),
    FRONTEND_URL: z.string().optional(),
    SESSION_CROSS_SITE_ORIGINS: z.string().optional(),
    APP_ORIGIN: z.string().optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().optional(),
  })
  .parse(process.env)

export const production = config.NODE_ENV === 'production'
// Render terminates HTTPS even when NODE_ENV was copied from a local .env.
// Keep the session transport policy independent of database and recovery mode.
export const secureSessionCookies =
  production || (config.NODE_ENV !== 'test' && process.env.RENDER === 'true')
const configured =
  config.FRONTEND_URL?.trim() || config.APP_ORIGIN?.trim() || (production ? '' : 'http://localhost:5173')
// Browsers omit the trailing slash from Origin, even when copied site URLs include it.
const parseOrigins = (value: string) => value.split(',').map((s) => s.trim().replace(/\/$/, ''))
export const origins = parseOrigins(configured)
for (const origin of origins) {
  const url = URL.parse(origin)
  if (
    !url ||
    url.origin !== origin ||
    url.hostname.includes('*') ||
    !(url.protocol === 'https:' || (!production && url.protocol === 'http:'))
  )
    throw Error('Set FRONTEND_URL to exact frontend origins without paths. Production requires HTTPS.')
}
if (production && !config.MONGODB_URI?.match(/^mongodb(\+srv)?:\/\//))
  throw Error('Set a production MongoDB URI')

export const env = { ...config, APP_ORIGIN: origins[0] }
export const allowedOrigin = (origin?: string): origin is string =>
  typeof origin === 'string' && origins.includes(origin)

// Some proxies omit Fetch Metadata. Only already approved HTTPS origins can
// opt into a partitioned session independently of the browser's header.
const configuredSites = config.SESSION_CROSS_SITE_ORIGINS?.trim()
const crossSiteOrigins = secureSessionCookies && configuredSites ? parseOrigins(configuredSites) : []
if (crossSiteOrigins.some((origin) => !allowedOrigin(origin)))
  throw Error('SESSION_CROSS_SITE_ORIGINS must be a subset of FRONTEND_URL')

export function usePartitionedSession(origin?: string, fetchSite?: string) {
  return (
    secureSessionCookies &&
    allowedOrigin(origin) &&
    origin.startsWith('https://') &&
    (crossSiteOrigins.includes(origin) || fetchSite === 'cross-site')
  )
}
