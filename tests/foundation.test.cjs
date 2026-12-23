const { test, before: beforeAll, after: afterAll } = require('node:test')
const assert = require('node:assert/strict')
const { io } = require('socket.io-client')
const { once } = require('node:events')
const setup = require('./setup.cjs')
let x
beforeAll(async () => {
  x = await setup()
})
afterAll(async () => {
  if (x) await x.close()
  else await require('../dist/db').disconnect()
})
test('three roles, protected sessions, CSRF, enrollment and classroom isolation', async () => {
  const { admin, other, teacher, client, student, origin, base } = x
  await client.get('/api/me').expect(401)
  await client.post('/api/logout').set({ Origin: origin, Cookie: admin.cookie }).expect(403)
  await student.call('get', '/users').expect(403)
  await other.call('get', base + '/members').expect(403)
  assert.equal((await teacher.call('get', base + '/members')).body.length, 2)
  assert.equal((await student.call('get', '/rooms')).body.length, 1)
  await student.call('post', base + '/members', {}).expect(403)
  await teacher.call('post', base + '/members', { csv: 'email\nx' }).expect(400)
  const settings = (await client.get('/api/settings')).body
  await admin.call('put', '/settings', { ...settings, title: 'Academy' }).expect(200)
  assert.equal((await client.get('/api/settings')).body.title, 'Academy')
  const { body: reset } = await admin
    .call('post', '/users/' + student.user._id + '/reset', {})
    .expect(200)
  const credentials = { token: reset.token, password: require('node:crypto').randomUUID() }
  await client.post('/api/reset').set('Origin', origin).send(credentials).expect(200)
  await client.post('/api/reset').set('Origin', origin).send(credentials).expect(400)
  await student.call('get', '/me').expect(401)
  await admin.call('patch', '/users/' + student.user._id, { active: false }).expect(200)
  await client
    .post('/api/login')
    .set('Origin', origin)
    .send({ email: student.user.email, password: credentials.password })
    .expect(401)
  await student.call('get', '/me').expect(401)
})
test(
  'authenticated sockets, isolation, pause, resume, speed, deterministic step and reconnect',
  { timeout: 60000 },
  async (t) => {
    const { teacher, peer, base, room, instance, origin, other } = x
    const drawings = [
      {
        id: require('node:crypto').randomUUID(),
        tool: 'Horizontal',
        points: [{ time: 100, price: 12 }],
        text: '',
      },
    ]
    await peer.call('put', base + '/drawings?symbol=AURIX', drawings).expect(200)
    assert.deepEqual((await peer.call('get', base + '/drawings?symbol=AURIX')).body, drawings)
    assert.deepEqual((await teacher.call('get', base + '/drawings?symbol=AURIX')).body, [])
    const control = (action, data = {}) =>
      teacher.call('post', base + '/control', { action, ...data }).expect(200)
    await peer.call('post', base + '/control', { action: 'start' }).expect(403)
    await control('start')
    await control('pause')
    await x.admin.call('delete', '/users/' + peer.user._id).expect(409)
    await x.admin
      .call('delete', '/users/' + teacher.user._id, { replacement: other.user._id })
      .expect(409)
    const socket = async (u) => {
      const {
        body: { csrf },
      } = await u.call('get', '/me')
      const s = io('http://127.0.0.1:' + instance.server.address().port, {
        transports: ['websocket'],
        extraHeaders: { Cookie: u.cookie, Origin: origin },
        auth: { room: room._id, csrf },
        forceNew: true,
        reconnection: false,
      })
      t.after(() => s.close())
      return s
    }
    const denied = await socket(other)
    await once(denied, 'connect_error')
    const a = await socket(peer)
    await once(a, 'market:snapshot')
    const b = await socket(teacher)
    await once(b, 'market:snapshot')
    const delivered = once(a, 'teacher:drawings')
    await teacher.call('put', base + '/drawings?symbol=AURIX', drawings).expect(200)
    await teacher.call('post', base + '/broadcast', { symbol: 'AURIX' }).expect(200)
    assert.deepEqual((await delivered)[0].drawings, drawings)
    await peer.call('post', base + '/broadcast', { symbol: 'AURIX' }).expect(403)
    const both = Promise.all([once(a, 'market:tick'), once(b, 'market:tick')])
    await control('resume')
    const [[one], [two]] = await both
    assert.deepEqual(one, two)
    assert(!('events' in one))
    const order = {
      run: one.id,
      action: 'submit',
      ticket: {
        key: require('node:crypto').randomUUID(),
        type: 'Market',
        side: 'Buy',
        symbol: 'AURIX',
        qty: 3,
      },
    }
    await Promise.all([
      peer.call('post', base + '/orders', order).expect(200),
      peer.call('post', base + '/orders', order).expect(200),
    ])
    assert.equal((await peer.call('get', base + '/portfolio')).body.trades.length, 1)
    await control('speed', { speed: 10 })
    const { body: paused } = await control('pause')
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal((await peer.call('get', base + '/market')).body.now, paused.now)
    await peer.call('post', base + '/orders', { ...order, action: 'square' }).expect(409)
    const { body: stepped } = await control('step', { frame: 60 })
    assert.equal((stepped.now - stepped.open) % 60, 0)
    a.disconnect()
    a.connect()
    assert.deepEqual((await once(a, 'market:snapshot'))[0], stepped)
    await control('resume')
    await once(a, 'market:tick')
    const { body: end } = await control('end')
    assert(end.now > stepped.now)
    assert.equal((await peer.call('get', base + '/portfolio')).body.positions.length, 0)
    await peer.call('post', base + '/journal', { text: 'Trade review' }).expect(200)
    const report = (await teacher.call('get', base + '/reports')).body
    const row = report.find((x) => x.user === peer.user._id)
    assert.equal(row.summary.trades, 2)
    assert.equal(row.notes[0].text, 'Trade review')
    assert.equal((await peer.call('get', base + '/reports')).body.length, 1)
    await teacher.call('get', base + '/annotations?symbol=AURIX&user=' + peer.user._id).expect(403)
    await peer.call('put', base + '/sharing', { share: true }).expect(200)
    await teacher.call('get', base + '/annotations?symbol=AURIX&user=' + peer.user._id).expect(200)
    await teacher
      .call('post', base + '/messages', { user: peer.user._id, text: 'Good review' })
      .expect(200)
    assert.equal((await peer.call('get', base + '/messages')).body[0].text, 'Good review')
    await control('replay', { run: end.id })
    const { body: pausedReplay } = await control('pause')
    const history = await peer.call('get', base + '/history?symbol=AURIX').expect(200)
    const recovered = require('../dist/app').application()
    await recovered.recover()
    try {
      const get = (path) =>
        require('supertest')(recovered.app)
          .get('/api' + base + path)
          .set('Cookie', peer.cookie)
          .expect(200)
      assert.deepEqual((await get('/market')).body, pausedReplay)
      assert.deepEqual((await get('/history?symbol=AURIX')).body, history.body)
      assert.equal((await get('/portfolio')).body.trades.length, 0)
      assert.equal((await get('/trades?run=' + end.id)).body.length, 2)
    } finally {
      await recovered.close()
    }
    const reset = { user: peer.user._id, run: pausedReplay.id, confirm: true }
    await peer.call('post', base + '/reset-capital', reset).expect(403)
    await teacher.call('post', base + '/reset-capital', reset).expect(200)
    await control('end')
  }
)

test('admin manages teacher and student accounts with protected roles and revocation', async () => {
  const { admin, teacher, peer, client, origin, db } = x
  const uuid = require('node:crypto').randomUUID
  const login = (email, password) =>
    client.post('/api/login').set('Origin', origin).send({ email, password })
  const adminPath = '/users/' + admin.user._id
  await admin.call('delete', adminPath).expect(403)
  await admin.call('patch', adminPath, { active: false }).expect(403)
  await admin.call('post', adminPath + '/reset', {}).expect(403)
  await admin.call('patch', '/users/' + uuid(), { name: 'Test' }).expect(404)
  for (const role of ['teacher', 'student']) {
    const data = { role, name: 'New ' + role, email: role + '2@example.org', password: uuid() }
    for (const user of [teacher, peer]) await user.call('post', '/users', data).expect(403)
    const { body: u } = await admin.call('post', '/users', data).expect(201)
    assert.equal(u.role, role)
    assert.equal(u.hash, undefined)
    const path = '/users/' + u._id
    for (const user of [teacher, peer]) {
      await user.call('patch', path, { name: 'Changed' }).expect(403)
      await user.call('delete', path).expect(403)
    }
    await admin.call('patch', path, { role: 'admin' }).expect(400)
    await admin.call('patch', path, {}).expect(400)
    await admin.call('patch', path, { password: 'short' }).expect(400)
    await admin.call('patch', path, { email: admin.user.email }).expect(409)
    const { headers } = await login(u.email, data.password).expect(200)
    const newEmail = role + '3@example.org'
    await admin
      .call('patch', path, { name: 'Updated ' + role, email: newEmail.toUpperCase() })
      .expect(200)
    await client.get('/api/me').set('Cookie', headers['set-cookie'][0].split(';')[0]).expect(401)
    await login(u.email, data.password).expect(401)
    const { body: edited } = await login(newEmail, data.password).expect(200)
    assert.equal(edited.user.name, 'Updated ' + role)
    const password = uuid()
    await admin.call('patch', path, { password, active: false }).expect(200)
    await login(newEmail, password).expect(401)
    await admin.call('patch', path, { active: true }).expect(200)
    await login(newEmail, data.password).expect(401)
    await login(newEmail, password).expect(200)
    const { body: reset } = await admin.call('post', path + '/reset', {}).expect(200)
    if (role === 'teacher') {
      const { body: classroom } = await admin
        .call('post', '/rooms', { ...x.room, name: 'Transferred lab', teacher: u._id })
        .expect(201)
      await admin.call('delete', path).expect(409)
      await admin.call('delete', path, { replacement: peer.user._id }).expect(409)
      await admin.call('delete', path, { replacement: teacher.user._id }).expect(200)
      assert.equal((await db.Rooms.findById(classroom._id)).teacher, teacher.user._id)
    } else {
      await teacher.call('post', x.base + '/members', { email: newEmail }).expect(200)
      await admin.call('delete', path).expect(200)
      assert.equal(await db.Members.countDocuments({ user: u._id }), 0)
    }
    assert.equal(await db.Sessions.countDocuments({ user: u._id }), 0)
    await client
      .post('/api/reset')
      .set('Origin', origin)
      .send({ token: reset.token, password: uuid() })
      .expect(400)
    await login(newEmail, password).expect(401)
    await admin.call('patch', path, { active: true }).expect(404)
    await admin.call('post', path + '/reset', {}).expect(404)
    await admin.call('delete', path).expect(404)
    assert(!(await admin.call('get', '/users')).body.some((user) => user._id === u._id))
    const fresh = (await admin.call('post', '/users', { ...data, email: newEmail }).expect(201)).body
    assert.notEqual(fresh._id, u._id)
    assert(await db.Audit.exists({ action: 'account.deleted', subject: u._id, actor: admin.user._id }))
  }
})
test('deleted students retain historical performance and lose room access', async () => {
  const { peer, admin, teacher, base } = x
  const runs = (await teacher.call('get', base + '/runs')).body
  const original = runs.at(-1)._id
  const path = base + '/reports?run=' + original
  const old = (await teacher.call('get', path)).body.find((row) => row.user === peer.user._id)
  assert.equal(old.summary.trades, 2)
  await admin.call('delete', '/users/' + peer.user._id).expect(200)
  await peer.call('get', base + '/market').expect(401)
  const retained = (await teacher.call('get', path)).body.find((row) => row.user === peer.user._id)
  assert.equal(retained.name, old.name)
  assert.deepEqual(retained.book.trades, old.book.trades)
})
