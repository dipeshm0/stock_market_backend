process.env.NODE_ENV = 'test'
process.env.PORT = process.env.E2E_PORT || '4087'
process.env.FRONTEND_URL = process.env.E2E_FRONTEND_URL || 'http://127.0.0.1:5187'
if (!process.env.TICKROOM_E2E_KEY) {
  throw Error('Set a temporary TICKROOM_E2E_KEY in the test server and Playwright environments')
}
const { application } = require('../dist/app')
const { connect, seed, disconnect } = require('../dist/db')
const { classroom } = require('./fixture.cjs')

async function main() {
  await connect()
  await seed()
  await classroom(process.env.TICKROOM_E2E_KEY)
  const { server, close } = application()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(Number(process.env.PORT), '127.0.0.1', resolve)
  })
  console.log('Disposable test API ready on port', process.env.PORT)

  async function stop() {
    await close()
    await disconnect()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
main().catch(async (e) => {
  console.error(e.name)
  await disconnect()
  process.exit(1)
})
