const { test, before: beforeAll, after: afterAll } = require('node:test')
const assert = require('node:assert/strict')
const setup = require('./setup.cjs')
const { randomUUID } = require('node:crypto')
const { preset } = require('../dist/contracts/region')
let f
beforeAll(async () => {
  f = await setup()
})
afterAll(async () => (f ? f.close() : require('../dist/db').disconnect()))
test('defaults affect new classrooms only, immutable historical session region and role isolation', async () => {
  const { admin, teacher, room, base, student } = f
  const settings = (await admin.call('get', '/settings')).body
  await teacher.call('put', '/settings', { ...settings, ...preset('US') }).expect(403)
  await admin.call('put', '/settings', { ...settings, ...preset('US') }).expect(200)
  const { body: us } = await teacher
    .call('post', '/rooms', { name: 'US Market', teacher: room.teacher, symbols: ['AURIX'] })
    .expect(201)
  assert.equal(us.region.currency, 'USD')
  await teacher.call('put', base, { ...room, region: us.region }).expect(409)
  const { body: run } = await teacher
    .call('post', '/rooms/' + us._id + '/control', { action: 'start' })
    .expect(200)
  await admin.call('put', '/settings', { ...settings, ...preset('UK') }).expect(200)
  const saved = await require('../dist/runtime').Runs.findById(run.id)
  assert.equal(saved.settings.region.currency, 'USD')
  assert.ok(!(await student.call('get', '/rooms')).body[0].region)
  await student.call('put', base + '/rules', {}).expect(403)
})
test('private flags, review and original evidence after false-positive resolution', async () => {
  const { student, other, peer, teacher, base } = f
  const { body: run } = await teacher.call('post', base + '/control', { action: 'start' }).expect(200)
  const body = {
    run: run.id,
    action: 'submit',
    ticket: { key: randomUUID(), symbol: 'AURIX', qty: 1, type: 'Market', side: 'Buy' },
  }
  await student.call('post', base + '/orders', body).expect(200)
  await student.call('post', base + '/orders', body).expect(200)
  const url = base + '/mistakes'
  const {
    body: { list },
  } = await student.call('get', url).expect(200)
  assert.equal(list.length, 1)
  assert.equal((await peer.call('get', url + '?user=' + student.user._id)).body.list.length, 0)
  await other.call('get', url).expect(403)
  const path = url + '/' + list[0]._id
  await student.call('patch', path, {}).expect(403)
  await teacher.call('patch', path, { review: 'False positive', feedback: 'Discussed' }).expect(200)
  const { body: result } = await student.call('get', url).expect(200)
  assert.deepEqual(result.list[0].evidence, list[0].evidence)
  assert.equal(result.list[0].review, 'False positive')
})
