process.env.NODE_ENV = 'test'
process.env.FRONTEND_URL = 'https://app.example.org/, https://class.example.org'
const { application } = require('../dist/app')
const request = require('supertest')

test('health, credentialed preflight and socket handshakes share the origin allowlist', async () => {
  let ready = false
  const api = application(() => ready)
  const client = request(api.server)
  const handshake = () => client.get('/socket.io/?EIO=4&transport=polling')
  try {
    await client.get('/health').expect(503)
    ready = true
    await client.get('/health').expect(200, { status: 'ok' })
    for (const origin of ['https://app.example.org', 'https://class.example.org']) {
      await client
        .options('/api/rooms')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'PATCH')
        .set('Access-Control-Request-Headers', 'content-type,x-csrf-token')
        .expect('Access-Control-Allow-Origin', origin)
        .expect('Access-Control-Allow-Credentials', 'true')
        .expect('Access-Control-Allow-Headers', /X-CSRF-Token/i)
        .expect('Access-Control-Allow-Methods', /PATCH/)
        .expect('Vary', /Origin/)
        .expect(204)
      await handshake()
        .set('Origin', origin)
        .expect('Access-Control-Allow-Origin', origin)
        .expect('Access-Control-Allow-Credentials', 'true')
        .expect(200)
    }
    for (const origin of ['https://app.example.org.invalid', 'null', 'http://app.example.org']) {
      await client.options('/api/login').set('Origin', origin).expect(403)
      await client.post('/api/login').set('Origin', origin).expect(403)
      await handshake().set('Origin', origin).expect(403)
    }
    await handshake().expect(403)
    await client.post('/api/logout').expect(403)
  } finally {
    await api.close()
  }
})
