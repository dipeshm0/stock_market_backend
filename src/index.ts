import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { application } from './app'
import { origins, secureSessionCookies, usePartitionedSession } from './config'
import mongoose from 'mongoose'
import { connect, disconnect, env } from './db'
import { databaseError, retryableConnectionError } from './databaseStatus'
import { localDemo } from './demo'

const atlas = !!env.MONGODB_URI?.startsWith('mongodb+srv:')
async function main() {
  const remoteDev = env.NODE_ENV === 'development' && !!env.MONGODB_URI
  let ready = false
  const { server, close: shutdown, recover } = application(
    () => ready && mongoose.connection.readyState === 1
  )
  async function listen() {
    server.listen(env.PORT, '0.0.0.0')
    await once(server, 'listening')
  }

  // Give Vite a live HTTP endpoint while Atlas is starting or its access list is changing.
  if (remoteDev) await listen()
  for (;;) {
    try {
      await connect()
      break
    } catch (error) {
      if (!remoteDev || !retryableConnectionError(error)) throw error
      await disconnect()
      console.warn(databaseError(error, atlas), 'Retrying in 15 seconds.')
      await delay(15000)
    }
  }
  if (!env.MONGODB_URI && env.NODE_ENV === 'development') await localDemo()
  await recover()
  ready = true
  if (!remoteDev) await listen()
  console.log('Tickroom API ready on port', env.PORT)
  if (process.env.RENDER === 'true') {
    const explicit = origins.filter((origin) => usePartitionedSession(origin)).length
    console.log(
      `Render NODE_ENV=${env.NODE_ENV} Secure=${secureSessionCookies} explicitCrossSiteOrigins=${explicit}`
    )
  }

  async function close() {
    ready = false
    try {
      await shutdown()
    } catch {
      console.error('Failed to save the final checkpoint')
      process.exitCode = 1
    } finally {
      await disconnect()
    }
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
main().catch(async (error) => {
  if (error?.code === 'EADDRINUSE') console.error('API port already in use', env.PORT)
  else console.error('Startup failed.', databaseError(error, atlas))
  await disconnect()
  process.exit(1)
})
