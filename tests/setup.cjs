process.env.NODE_ENV = 'test'
process.env.APP_ORIGIN = 'http://127.0.0.1:5173'
const request = require('supertest'),
  { randomUUID } = require('node:crypto')
const api = require('../dist/app'),
  db = require('../dist/db'),
  { hash } = require('../dist/security')
const origin = process.env.APP_ORIGIN
async function setup() {
  await db.connect()
  await db.seed()
  const instance = api.application()
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve))
  const client = request(instance.server),
    users = {},
    pw = randomUUID(),
    digest = await hash(pw)
  for (const key of ['admin', 'teacher', 'student', 'other', 'peer']) {
    const role = key === 'other' ? 'teacher' : key === 'peer' ? 'student' : key
    const user = await db.Users.create({
      name: 'Test ' + key,
      email: key + '@test.example',
      hash: digest,
      role,
    })
    const login = await client
      .post('/api/login')
      .set('Origin', origin)
      .send({ email: user.email, password: pw })
      .expect(200)
    const cookie = login.headers['set-cookie'][0].split(';')[0]
    const call = (method, path, body) =>
      client[method]('/api' + path)
        .set({ Origin: origin, Cookie: cookie, 'X-CSRF-Token': login.body.csrf })
        .send(body)
    users[key] = { call, cookie, user }
  }
  const data = {
    name: 'Market Lab',
    teacher: users.teacher.user._id,
    symbols: ['AURIX', 'VANTA'],
    capital: 100000000,
    interval: 250,
  }
  const { body: room } = await users.teacher.call('post', '/rooms', data).expect(201)
  const base = '/rooms/' + room._id
  for (const k of ['student', 'peer'])
    await users.teacher.call('post', base + '/members', { email: users[k].user.email }).expect(200)
  return {
    ...users,
    instance,
    base,
    room,
    client,
    origin,
    db,
    close: async () => {
      await instance.close?.()
      instance.server.close()
      await db.disconnect()
    },
  }
}
module.exports = setup
