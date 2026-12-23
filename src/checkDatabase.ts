import 'dotenv/config'
import { mongo } from 'mongoose'
import { databaseError } from './databaseStatus'

// Deliberately bypass model initialization, seeding and market recovery for this read-only check.
async function check() {
  const uri = process.env.MONGODB_URI
  if (!uri) {
    console.log('No MONGODB_URI configured. Development uses the local replica set.')
    return
  }
  let client: mongo.MongoClient | undefined
  try {
    client = new mongo.MongoClient(uri, { serverSelectionTimeoutMS: 12000 })
    await client.connect()
    await client.db().command({ ping: 1 })
    const topology = await client.db().admin().command({ hello: 1 })
    if (!topology.setName && topology.msg !== 'isdbgrid') {
      console.error('Connected, but Tickroom needs a replica set or sharded cluster.')
      process.exitCode = 1
      return
    }
    console.log('MongoDB connection and replica set check passed.')
    if (client.db().databaseName === 'test') {
      console.warn(
        'The URI selects the test database. Specify a dedicated database name in the URI before starting Tickroom.'
      )
    }
  } catch (error) {
    console.error(databaseError(error, uri.startsWith('mongodb+srv:')))
    process.exitCode = 1
  } finally {
    await client?.close()
  }
}
void check()
