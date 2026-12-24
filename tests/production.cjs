// Start the compiled service against a disposable replica set, even when .env points at Atlas.
process.env.NODE_ENV = 'test'
process.env.FRONTEND_URL = 'https://app.example.org'
const assert = require('node:assert/strict')
const { fork, execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { createServer } = require('node:net')
const { setTimeout: delay } = require('node:timers/promises')
const { io } = require('socket.io-client')
const mongoose = require('mongoose')
const db = require('../dist/db')
const { classroom } = require('./fixture.cjs')

async function main() {
  const portCheck = createServer().listen(0, '127.0.0.1')
  await once(portCheck, 'listening')
  const port = portCheck.address().port
  portCheck.close()
  const origin = process.env.FRONTEND_URL
  const remoteOrigin = 'https://class.example.net'
  const url = 'http://127.0.0.1:' + port
  let child, socket
  try {
    await db.connect()
    const { host, port: dbPort, name } = mongoose.connection
    assert.equal(name, 'tickroom_test')
    assert.equal(host, '127.0.0.1')
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      FRONTEND_URL: origin + ',' + remoteOrigin,
      SESSION_CROSS_SITE_ORIGINS: remoteOrigin,
      PORT: String(port),
      MONGODB_URI: 'mongodb://' + host + ':' + dbPort + '/' + name,
    }
    for (let i = 0; i < 2; i++)
      execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'seed'], { env, stdio: 'inherit' })
    assert.equal(await db.Stocks.countDocuments(), db.demoStocks.length)
    assert.equal(await db.Settings.countDocuments(), 1)
    const password = randomUUID()
    const room = await classroom(password)

    async function start() {
      const [node, entry] = require('../package.json').scripts.start.split(' ')
      assert.equal(node, 'node')
      child = fork(entry, [], { env })
      for (let n = 0; n < 450; n++) {
        assert.equal(child.exitCode, null, 'API exited early')
        const health = await fetch(url + '/health').catch(() => null)
        if (health?.ok) return
        await delay(200)
      }
      throw Error('Production server did not become ready')
    }
    await start()

    function checkCookie(cookie, crossSite) {
      const sameSite = crossSite ? 'SameSite=None' : 'SameSite=Strict'
      for (const flag of ['Secure', 'HttpOnly', 'Path=/', sameSite])
        assert(cookie.includes(flag), 'Missing production cookie attribute ' + flag)
      assert.equal(cookie.includes('Partitioned'), crossSite)
    }

    async function login(role, site, frontend = origin) {
      const metadata = site ? { 'Sec-Fetch-Site': site } : {}
      const res = await fetch(url + '/api/login', {
        method: 'POST',
        headers: {
          ...metadata,
          Origin: frontend,
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({ email: role + '@tickroom.test', password }),
      })
      assert.equal(res.status, 200)
      const cookie = res.headers.get('set-cookie')
      checkCookie(cookie, frontend === remoteOrigin || site === 'cross-site')
      const { csrf } = await res.json()
      const headers = { ...metadata, Cookie: cookie.split(';')[0], Origin: frontend }
      async function call(path, data) {
        const result = await fetch(url + '/api/rooms/' + room._id + path, {
          method: data ? 'POST' : 'GET',
          headers: { ...headers, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify(data),
        })
        assert.equal(result.status, 200, path)
        return result.json()
      }
      return { call, headers, csrf }
    }

    for (const [action, site, frontend] of [
      ['logout', 'cross-site', origin],
      ['logout', undefined, remoteOrigin],
      ['password', undefined, remoteOrigin],
    ]) {
      const { headers, csrf } = await login('admin', site, frontend)
      const rooms = () => fetch(url + '/api/rooms', { headers })
      assert.equal((await rooms()).status, 200)
      const denied = await fetch(url + '/api/logout', { method: 'POST', headers })
      assert.equal(denied.status, 403)
      const res = await fetch(url + '/api/' + action, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(action === 'password' ? { current: password, password: randomUUID() } : {}),
      })
      assert.equal(res.status, 200)
      const cleared = res.headers.get('set-cookie')
      checkCookie(cleared, true)
      assert(cleared.startsWith('sid=;') && cleared.includes('Expires='))
      assert.equal((await rooms()).status, 401)
    }
    console.log(
      'Cross-site cookies with and without Fetch Metadata, CSRF, logout and password revocation passed'
    )

    const teacher = await login('teacher', 'same-site')
    const student = await login('student')
    const run = await teacher.call('/control', { action: 'start' })
    socket = io(url, {
      transports: ['websocket'],
      extraHeaders: student.headers,
      auth: { room: room._id, csrf: student.csrf },
    })
    const event = (name) => once(socket, name, { signal: AbortSignal.timeout(120000) })
    await event('market:snapshot')
    const [tick] = await event('market:tick')
    assert(tick.bars.AURIX.length)
    const order = {
      run: run.id,
      action: 'submit',
      ticket: { key: randomUUID(), symbol: 'AURIX', type: 'Market', side: 'Buy', qty: 1 },
    }
    const book = await student.call('/orders', order)
    assert.equal(book.trades.length, 1)
    const disconnected = event('disconnect')
    child.kill('SIGKILL')
    await disconnected
    const reconnected = event('market:snapshot')
    await start()
    const [snapshot] = await reconnected
    assert.equal(snapshot.id, run.id)
    assert.equal(snapshot.status, 'paused')
    const restored = await student.call('/portfolio')
    for (const field of ['initial', 'fees', 'realized', 'trades', 'positions', 'orders'])
      assert.deepEqual(restored[field], book[field])
    assert.equal((await student.call('/orders', order)).trades.length, 1)
    await teacher.call('/control', { action: 'resume' })
    await event('market:tick')
    await teacher.call('/control', { action: 'end' })
    console.log('Production startup, seed, cookie flags, socket reconnect and order recovery passed')
  } finally {
    socket?.close()
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    await db.disconnect()
  }
}
main().catch((err) => {
  console.error(err.name, err.stack?.split('\n').find((line) => line.includes('production.cjs')))
  process.exitCode = 1
})
