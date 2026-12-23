import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { io, type Socket } from 'socket.io-client'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { Snapshot } from '../src/contracts/live'
process.env.NODE_ENV = 'test'
process.env.APP_ORIGIN = 'http://127.0.0.1:5173'
async function main() {
  const { application } = await import('../src/app')
  const { connect, disconnect, Users, Members, Rooms, Sessions, demoStocks, seed, env } =
    await import('../src/db')
  const { hash, digest, secret } = await import('../src/security')
  const { classInput } = await import('../src/contracts/contracts')
  const server = application()
  await connect()
  const sockets: Socket[] = []
  try {
    await seed()
    const room = await Rooms.create({
      ...classInput.parse({
        name: 'Load test',
        teacher: randomUUID(),
        symbols: demoStocks.map((s) => s.symbol),
        capital: 100000000,
        interval: 500,
      }),
      code: 'LOCAL',
    })
    const digestPW = await hash(secret())
    const rows = Array.from({ length: 100 }, (_, i) => ({
      user: randomUUID(),
      email: 'learner' + i + '@test.example',
      token: secret(),
    }))
    await Users.insertMany(
      rows.map((r) => ({
        _id: r.user,
        name: 'Load student',
        email: r.email,
        hash: digestPW,
        role: 'student',
      }))
    )
    await Sessions.insertMany(
      rows.map((r) => ({
        _id: digest(r.token),
        user: r.user,
        kind: 'login',
        version: 0,
        expires: new Date(Date.now() + 300000),
      }))
    )
    await Members.insertMany(rows.map((r) => ({ user: r.user, room: room._id })))
    await new Promise<void>((ready) => server.server.listen(0, '127.0.0.1', ready))
    const address = server.server.address()
    if (!address || typeof address === 'string') throw Error('Loopback listener failed')
    await server.start(room.toObject())
    const results = []
    const delay = monitorEventLoopDelay({ resolution: 10 })
    delay.enable()
    for (const count of [10, 30, 50, 100]) {
      const started = performance.now()
      await Promise.all(
        rows.slice(0, count).map(async (r) => {
          const socket = io('http://127.0.0.1:' + address.port, {
            autoConnect: false,
            extraHeaders: { Cookie: 'sid=' + r.token, Origin: env.APP_ORIGIN },
            auth: { room: room._id, csrf: digest('csrf:' + r.token) },
            transports: ['websocket'],
            forceNew: true,
            reconnection: false,
          })
          sockets.push(socket)
          const ready = Promise.race([
            once(socket, 'market:snapshot'),
            once(socket, 'connect_error').then(() => {
              throw Error('Connection refused')
            }),
          ])
          socket.connect()
          await ready
        })
      )
      const join = Math.round(performance.now() - started)
      await new Promise((r) => setTimeout(r, 1000))
      const gaps: number[] = [],
        seen = new Map<number, number>(),
        prices = new Map<number, string>()
      let missing = 0,
        divergent = 0
      delay.reset()
      const cpu = process.cpuUsage(),
        t0 = performance.now()
      for (const socket of sockets) {
        let last = 0,
          at = 0
        socket.on('market:tick', (s: Snapshot) => {
          if (last) {
            missing += Math.max(0, s.seq - last - 1)
            gaps.push(performance.now() - at)
          }
          last = s.seq
          at = performance.now()
          seen.set(s.seq, (seen.get(s.seq) ?? 0) + 1)
          const price = s.quotes.map((q) => q.price).join()
          if (prices.has(s.seq) && prices.get(s.seq) !== price) divergent++
          prices.set(s.seq, price)
        })
      }
      await new Promise((r) => setTimeout(r, 12000))
      const elapsed = performance.now() - t0
      const usage = process.cpuUsage(cpu)
      const connected = sockets.filter((s) => s.connected).length
      for (const s of sockets.splice(0)) s.disconnect()
      gaps.sort((a, b) => a - b)
      const result = {
        count,
        connected,
        joinMs: join,
        seconds: +(elapsed / 1000).toFixed(2),
        broadcasts: seen.size,
        deliveries: [...seen.values()].reduce((a, b) => a + b, 0),
        completeBatches: [...seen.values()].filter((n) => n === count).length,
        missing,
        divergent,
        p95IntervalMs: Math.round(gaps[Math.floor(gaps.length * 0.95)]),
        p95LoopMs: +(delay.percentile(95) / 1e6).toFixed(2),
        cpuCorePct: Math.round((usage.user + usage.system) / (10 * elapsed)),
        rssMB: Math.round(process.memoryUsage().rss / 1048576),
      }
      results.push(result)
      console.log(result)
      writeFileSync('benchmark-latest.json', JSON.stringify(results, null, 2))
    }
    delay.disable()
  } finally {
    for (const s of sockets) s.disconnect()
    await server.close()
    await disconnect()
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'Benchmark failed')
  process.exitCode = 1
})
