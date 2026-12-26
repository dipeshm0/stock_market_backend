const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const setup = require('./setup.cjs')
const { randomUUID } = require('node:crypto')
const { template } = require('../dist/contracts/exam')
const { Attempts, Exams } = require('../dist/examinations')
const { application } = require('../dist/app')
const { Portfolios } = require('../dist/books')
const { io } = require('socket.io-client')
const { once } = require('node:events')
let f, url, config, id, attempt, base, control, order
before(async () => {
  f = await setup()
  url = f.base + '/exams'
  config = {
    ...template('Risk Management Challenge', f.room),
    symbols: ['AURIX'],
    students: [f.student.user._id],
    currency: 'USD',
    capital: 10000000,
    maxTrades: 1,
  }
})
after(async () => (f ? f.close() : require('../dist/db').disconnect()))
test('draft, scheduling, assignments, hidden conditions and frozen config', async () => {
  const { student, teacher, peer, other } = f
  await student.call('post', url, config).expect(403)
  await teacher.call('post', url, { ...config, students: [randomUUID()] }).expect(400)
  await teacher.call('post', url, { ...config, weights: { ...config.weights, risk: 5 } }).expect(400)
  const draft = await teacher.call('post', url, config).expect(201)
  id = draft.body.id
  base = url + '/' + id
  await other.call('get', base).expect(403)
  assert.deepEqual((await student.call('get', url)).body, [])
  await teacher
    .call('put', base, { ...config, scheduled: new Date(Date.now() + 60000).toISOString() })
    .expect(200)
  control = (action, data = {}) => teacher.call('post', base + '/control', { action, ...data })
  await control('schedule').expect(200)
  await peer.call('get', base).expect(403)
  const visible = (await student.call('get', url).expect(200)).body
  assert.equal(visible.length, 1)
  assert.equal(visible[0].scenario, undefined)
  await control('start').expect(200)
  await teacher.call('put', base, config).expect(409)
  const view = (await student.call('get', base)).body
  assert.equal(view.status, 'ACTIVE')
  assert.ok(!JSON.stringify(view).includes('High volatility'))
  assert.equal(view.seed, undefined)
  const begin = { confirm: true, number: 1 }
  await peer.call('post', base + '/begin', begin).expect(403)
  const a = await student.call('post', base + '/begin', begin).expect(201)
  assert.equal((await student.call('post', base + '/begin', begin)).body.attempt, a.body.attempt)
  attempt = base + '/attempts/' + a.body.attempt
  await peer.call('get', attempt + '/portfolio').expect(403)
  await student.call('get', attempt + '/history?symbol=VANTA').expect(403)
  const run = a.body.attempt
  order = (extra = {}) =>
    student.call('post', attempt + '/orders', {
      run,
      action: 'submit',
      ticket: { type: 'Market', side: 'Buy', symbol: 'AURIX', key: randomUUID(), qty: 1, ...extra },
    })
  await order().expect(409)
  await order({ stop: 10000, qty: 40 }).expect(409)
  await order({ symbol: 'VANTA', stop: 115000 }).expect(400)
  await control('pause').expect(200)
  const paused = (await student.call('get', base)).body
  await order({ stop: 110000 }).expect(409)
  assert.equal((await student.call('get', base)).body.remaining, paused.remaining)
  await control('resume').expect(200)
  const key = randomUUID()
  await order({ key, stop: 110000 }).expect(200)
  const repeat = await order({ key, stop: 110000 }).expect(200)
  assert.equal(repeat.body.trades.length, 1)
  await order({ stop: 110000 }).expect(409)
  await student.call('get', f.base + '/portfolio').expect(409)
})
test('authenticated exam socket receives no future data and reconnects', async () => {
  const login = await f.student.call('get', '/me')
  const socket = io('http://127.0.0.1:' + f.instance.server.address().port, {
    autoConnect: false,
    transports: ['websocket'],
    extraHeaders: { Origin: f.origin, Cookie: f.student.cookie },
    auth: { csrf: login.body.csrf, room: f.room._id, exam: id, attempt: attempt.split('/').at(-1) },
  })
  try {
    for (let i = 0; i < 2; i++) {
      const snap = once(socket, 'examination:snapshot', { signal: AbortSignal.timeout(6000) })
      socket.connect()
      const [s] = await snap
      assert.deepEqual(
        s.quotes.map((q) => q.symbol),
        ['AURIX']
      )
      assert.ok(!/seed|events|scenario/.test(JSON.stringify(s)))
      socket.disconnect()
    }
  } finally {
    socket.close()
  }
})
test('live monitor, exactly-once close, manual override reason, access and publication', async () => {
  const { teacher, student, peer } = f
  const live = await teacher.call('get', base + '/monitor').expect(200)
  assert.equal(live.body[0].open, 1)
  await student.call('get', base + '/monitor').expect(403)
  await student.call('get', attempt).expect(403)
  const submit = () => student.call('post', attempt + '/submit', { confirm: true }).expect(200)
  await Promise.all([submit(), submit()])
  const detail = await teacher.call('get', attempt).expect(200)
  assert.equal(detail.body.book.trades.length, 2)
  assert.equal(detail.body.book.positions.length, 0)
  assert.equal(detail.body.attempt.score.completed, 1)
  await student.call('get', attempt).expect(403)
  await teacher
    .call('patch', attempt, { feedback: 'Review', override: { marks: 80, reason: '' } })
    .expect(400)
  await teacher
    .call('patch', attempt, { feedback: 'Review', override: { marks: 80, reason: 'Reviewed stop' } })
    .expect(200)
  assert.equal(
    await f.db.Audit.countDocuments({ subject: detail.body.attempt._id, action: /exam.override/ }),
    1
  )
  await control('end', { confirm: true }).expect(200)
  await control('publish').expect(200)
  const result = await student.call('get', attempt).expect(200)
  assert.equal(result.body.attempt.override.marks, 80)
  await peer.call('get', attempt).expect(403)
  await control('archive').expect(200)
  await control('duplicate').expect(201)
})
test('two students see identical market history, hidden seeds, enforced order and indicator lists, separate portfolios', async () => {
  const { teacher, student, peer } = f
  const data = {
    ...config,
    students: [],
    orderTypes: ['Market'],
    indicators: [],
    rules: { ...config.rules, mandatoryStop: false },
    visibility: 'Staff only',
  }
  const {
    body: { id },
  } = await teacher.call('post', url, data).expect(201)
  const path = url + '/' + id
  const control = (action) =>
    teacher.call('post', path + '/control', { action, confirm: true }).expect(200)
  await control('start')
  const paths = await Promise.all(
    [student, peer].map(
      async (u) =>
        path +
        '/attempts/' +
        (await u.call('post', path + '/begin', { number: 1, confirm: true }).expect(201)).body.attempt
    )
  )
  await control('pause')
  const [a, b] = await Promise.all(
    [student, peer].map((u, i) => u.call('get', paths[i] + '/history?symbol=AURIX').expect(200))
  )
  assert.deepEqual(a.body.bars, b.body.bars)
  await student.call('get', paths[1] + '/portfolio').expect(404)
  await peer.call('get', paths[0]).expect(404)
  await control('resume')
  const payload = {
    run: paths[0].split('/').at(-1),
    action: 'submit',
    ticket: { key: randomUUID(), symbol: 'AURIX', type: 'Limit', limit: 110000, side: 'Buy', qty: 1 },
  }
  await student.call('post', paths[0] + '/orders', payload).expect(403)
  await student
    .call('put', paths[0] + '/studies', [
      {
        id: randomUUID(),
        name: 'RSI',
        period: 14,
        slow: 26,
        signal: 9,
        factor: 2,
        color: '#ffffff',
        width: 1,
        enabled: true,
      },
    ])
    .expect(400)
  payload.ticket.type = 'Market'
  delete payload.ticket.limit
  await student.call('post', paths[0] + '/orders', payload).expect(200)
  assert.equal((await peer.call('get', paths[1] + '/portfolio')).body.positions.length, 0)
  await teacher.call('post', paths[0] + '/submit', { confirm: true }).expect(200)
  await student.call('post', paths[0] + '/orders', payload).expect(409)
  await control('end')
  await control('publish')
  await student.call('get', paths[0]).expect(403)
  assert.equal((await student.call('get', path)).body.attempts[0].score, undefined)
})
test('scheduled starts, repeated attempts, pending cancellation and mark to market', async () => {
  const { teacher, student } = f
  const data = {
    ...config,
    scheduled: new Date(Date.now() + 2500).toISOString(),
    maxAttempts: 2,
    maxTrades: 4,
    square: false,
    visibility: 'Immediate',
  }
  const path = url + '/' + (await teacher.call('post', url, data).expect(201)).body.id
  await teacher.call('post', path + '/control', { action: 'schedule' }).expect(200)
  for (let i = 0; i < 40; i++) {
    if ((await student.call('get', path)).body.status === 'ACTIVE') break
    await new Promise((r) => setTimeout(r, 250))
  }
  const run = (await student.call('post', path + '/begin', { confirm: true, number: 1 }).expect(201))
    .body.attempt
  const attempt = path + '/attempts/' + run
  for (const extra of [
    { type: 'Market', stop: 110000 },
    { type: 'Limit', limit: 30000, stop: 25000 },
  ]) {
    await student
      .call('post', attempt + '/orders', {
        run,
        action: 'submit',
        ticket: { key: randomUUID(), symbol: 'AURIX', side: 'Buy', qty: 1, ...extra },
      })
      .expect(200)
  }
  await student.call('post', attempt + '/submit', { confirm: true }).expect(200)
  const {
    body: { book },
  } = await student.call('get', attempt).expect(200)
  assert.equal(book.positions.length, 1)
  assert.ok(!book.orders.some((o) => o.status === 'pending'))
  await student.call('post', path + '/begin', { confirm: true, number: 1 }).expect(409)
  const second = await student.call('post', path + '/begin', { confirm: true, number: 2 }).expect(201)
  assert.notEqual(second.body.attempt, run)
  await teacher.call('post', path + '/control', { action: 'end', confirm: true }).expect(200)
})
test('restart reconstructs paused markets and auto-submits overdue attempts once', async () => {
  const { teacher, student, instance } = f
  const {
    body: { id },
  } = await teacher.call('post', url, { ...config, duration: 1 }).expect(201)
  const path = url + '/' + id
  await teacher.call('post', path + '/control', { action: 'start' }).expect(200)
  const {
    body: { attempt },
  } = await student.call('post', path + '/begin', { number: 1, confirm: true }).expect(201)
  await teacher.call('post', path + '/control', { action: 'pause' }).expect(200)
  const extra = []
  for (const autoSubmit of [true, false]) {
    const id = (await teacher.call('post', url, { ...config, duration: 1, autoSubmit }).expect(201)).body
      .id
    const path = url + '/' + id
    await teacher.call('post', path + '/control', { action: 'start' }).expect(200)
    const run = (await student.call('post', path + '/begin', { confirm: true, number: 1 }).expect(201))
      .body.attempt
    const ticket = {
      key: randomUUID(),
      symbol: 'AURIX',
      type: 'Market',
      stop: 110000,
      side: 'Buy',
      qty: 1,
    }
    await student
      .call('post', path + '/attempts/' + run + '/orders', { run, action: 'submit', ticket })
      .expect(200)
    await teacher.call('post', path + '/control', { action: 'pause' }).expect(200)
    extra.push({ id, run })
  }
  await instance.close()
  await Exams.updateOne({ _id: extra[0].id }, { endingBy: teacher.user._id })
  await Exams.updateOne({ _id: extra[1].id }, { status: 'ACTIVE', since: Date.now() - 61000 })
  const restarted = application()
  try {
    await restarted.recover()
    assert.ok(restarted.busy(f.room._id))
    for (const [i, { id, run }] of extra.entries()) {
      assert.equal((await Exams.findById(id)).status, 'COMPLETED')
      assert.equal((await Attempts.findById(run)).state, i ? 'Sealed' : 'Submitted')
      const { book } = await Portfolios.findOne({ run })
      assert.equal(book.trades.length, 2)
      assert.equal(book.positions.length, 0)
    }
  } finally {
    await restarted.close()
  }
  await Exams.updateOne({ _id: id }, { status: 'ACTIVE', since: Date.now() - 61000 })
  const after = application()
  try {
    await after.recover()
    for (const { run } of extra) assert.equal((await Portfolios.findOne({ run })).book.trades.length, 2)
    const a = await Attempts.findById(attempt)
    assert.equal(a.state, 'Submitted')
    assert.equal(a.score.outcome, 'Insufficient activity')
    assert.equal(a.score.total, 0)
    assert.equal(await Portfolios.countDocuments({ run: attempt }), 1)
    assert.equal((await Exams.findById(id)).status, 'COMPLETED')
  } finally {
    await after.close()
  }
})
