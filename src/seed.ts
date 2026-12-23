import { connect, disconnect, env, seed } from './db'
import { databaseError } from './databaseStatus'
connect()
  .then(seed)
  .then(() => console.log('Catalogue ready'))
  .catch((error) => {
    console.error('Seed failed.', databaseError(error, !!env.MONGODB_URI?.startsWith('mongodb+srv:')))
    process.exitCode = 1
  })
  .finally(disconnect)
