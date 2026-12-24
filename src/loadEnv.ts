import { resolve } from 'node:path'
import dotenv from 'dotenv'

// Both src/ (tsx) and dist/ (Node) are one level below the backend's .env.
// Keep host-provided variables and isolate automated tests from local secrets.
if (process.env.NODE_ENV !== 'test') {
  const path = resolve(__dirname, '..', '.env')
  const { error } = dotenv.config({ path, quiet: true, override: false })
  if (error && (error as NodeJS.ErrnoException).code !== 'ENOENT')
    throw Error('Unable to read the backend .env file')
}
