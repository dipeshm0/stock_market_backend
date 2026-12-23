const { databaseError, retryableConnectionError } = require('../dist/databaseStatus')

test('diagnoses a TLS alert wrapped by server selection without logging user or host data', () => {
  const cause = Object.assign(new Error('sensitive connection details'), {
    code: 'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR',
  })
  const error = Object.assign(new Error('private server'), {
    name: 'MongooseServerSelectionError',
    reason: { servers: new Map([['private hostname', { error: { cause } }]]) },
  })
  const text = databaseError(error, true)
  expect(retryableConnectionError(error)).toBe(true)
  expect(text).toMatch(/TLS handshake/)
  expect(text).toMatch(/IP Access List/)
  expect(text).not.toMatch(/private|sensitive/)
})
test.each([
  ['ENOTFOUND', 'DNS'],
  [18, 'authentication'],
  [13, 'permissions'],
  ['ECONNREFUSED', 'Cannot reach'],
  ['CERT_HAS_EXPIRED', 'certificate'],
])('classifies %s safely', (code, expected) => {
  expect(databaseError({ code }, true)).toContain(expected)
})
test('retry transient DNS failures and stop on permissions, authentication and invalid configuration', () => {
  expect(retryableConnectionError({ code: 'EAI_AGAIN' })).toBe(true)
  for (const code of [13, 18, 8000]) {
    const error = Object.assign(new Error(), { name: 'MongoServerSelectionError', code })
    expect(retryableConnectionError(error)).toBe(false)
  }
  expect(retryableConnectionError(new Error('configuration'))).toBe(false)
})
test('unknown driver messages are redacted', () => {
  expect(databaseError(new Error('confidential'), false)).not.toContain('confidential')
})

test('startup blocks API and socket traffic until recovery finishes', async () => {
  process.env.NODE_ENV = 'test'
  process.env.APP_ORIGIN = 'http://127.0.0.1:5173'
  const { application } = require('../dist/app')
  const request = require('supertest')
  let ready = false
  const app = application(() => ready)
  const client = request(app.server)
  const handshake = () =>
    client.get('/socket.io/?EIO=4&transport=polling').set('Origin', process.env.APP_ORIGIN)
  try {
    await client.get('/api/settings').expect(503).expect('Retry-After', '5')
    await client.get('/api/me').expect(503)
    await handshake().expect(403)
    ready = true
    await client.get('/api/me').expect(401)
    await handshake().expect(200)
  } finally {
    await app.close()
  }
})
