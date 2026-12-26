import { examinations } from './examinations'
import { reports } from './reports'
import { execute } from './orders'
import { insights, warnings } from './insights'
import { findings } from './behaviour'
import { account, type Book } from './contracts/book'
import { cancel, match, square } from './exchange'
import { Portfolios, Trades, persist, type Change } from './books'
import { limiter } from './security'
import { randomUUID } from 'node:crypto'
import { Server as HTTP } from 'node:http'
import { Server } from 'socket.io'
import { Router } from 'express'
import { z } from 'zod'
import mongoose, { Schema } from 'mongoose'
import { table, Stocks, Members } from './db'
import { allowedOrigin, origins, production } from './config'
import { access, audit, auth, check, digest, page, staff } from './security'
import { market, snapshot, advance, type State, type Bars } from './market'
import { scenario, type Event, type Scenario, type Status } from './contracts/scenario'
import { civil, wall, india } from './contracts/region'
import { frames, speeds, ticker, type Room, type Candle, type User } from './contracts/contracts'
const mixed = Schema.Types.Mixed
export const Runs = table<{
  room: string
  status: Status
  seed: number
  open: number
  events: Event[]
  settings: Room
}>('MarketSession', {
  room: { type: String, index: true },
  status: String,
  seed: Number,
  open: Number,
  events: [mixed],
  settings: mixed,
})
const Checkpoints = table<{ state: State }>('MarketCheckpoint', { state: mixed })
const Candles = table<{ run: string; seq: number; bars: Bars }>(
  'Candle',
  { run: String, seq: Number, bars: mixed },
  [['run', 'seq']]
)
const Scenarios = table<{ room: string; name: string; config: Scenario }>(
  'MarketScenario',
  { room: String, name: String, config: mixed },
  [['room', 'name']]
)
export type Engine = {
  state: State
  bars: Bars
  clock: number
  debt: number
  persisted: number
  lastSave: number
  pack: number
}
function createEngine(state: State, bars: Bars): Engine {
  return {
    state,
    bars,
    clock: performance.now(),
    debt: 0,
    pack: 0,
    persisted: state.open,
    lastSave: performance.now(),
  }
}
function tail(bars: Bars, from: number) {
  const result: Bars = {}
  for (const [k, v] of Object.entries(bars)) {
    let i = v.length - 1
    while (i > 0 && v[i - 1].time >= from) i--
    result[k] = v.slice(i)
  }
  return result
}
export function runtime(server: HTTP, room: Router, ready: () => boolean) {
  const io = new Server(server, {
    cors: { origin: origins, credentials: true },
    allowRequest: (req, cb) => cb(null, ready() && allowedOrigin(req.headers.origin)),
    maxHttpBufferSize: 8192,
    pingTimeout: 12000,
    pingInterval: 15000,
  })
  const engines = new Map<string, Engine>(),
    queues = new Map<string, Promise<unknown>>(),
    presence = new Map<string, number>()
  const pending = new Set<string>()
  insights(room, io)
  reports(
    room,
    io,
    presence,
    (id) => engines.get(id)?.state,
    async (run) => (await Checkpoints.findById(run).lean())?.state
  )
  const privateRoom = (room: string, user: string) => room + ':' + user
  const revoke = (user: string) => io.in('user:' + user).disconnectSockets()
  function locked<T>(id: string, job: () => Promise<T>) {
    const p = (queues.get(id) ?? Promise.resolve()).then(job)
    queues.set(
      id,
      p.catch(() => {})
    )
    return p
  }
  function current(id: string) {
    const e = engines.get(id)
    check(e, 'Start a session first', 409)
    return e
  }
  const busy = (id: string) => {
    const e = engines.get(id)
    return !!e && e.state.status !== 'ended'
  }
  const exams = examinations(room, io, locked, ready)
  io.use(async (socket, next) => {
    try {
      const token = socket.request.headers.cookie?.match(/(?:^|;\s*)sid=([\w-]+)/)?.[1]
      const { room, csrf, exam, attempt } = z
        .object({
          room: z.uuid(),
          csrf: z.string(),
          exam: z.uuid().optional(),
          attempt: z.uuid().optional(),
        })
        .strict()
        .parse(socket.handshake.auth)
      const user = await auth(token)
      check(user && csrf === digest('csrf:' + token))
      await access(user, room)
      if (exam || attempt) {
        check(exam && attempt)
        await exams.authorizeSocket(user, room, exam, attempt)
      }
      socket.data = { user, room, token, exam, attempt }
      next()
    } catch {
      next(Error('Access denied'))
    }
  })
  io.on('connection', (socket) => {
    const { room, user, token } = socket.data as { room: string; user: User; token: string }
    const key = privateRoom(room, user._id)
    const { exam, attempt } = socket.data
    socket.join([room, key, 'user:' + user._id, ...(exam ? ['exam:' + exam, 'attempt:' + attempt] : [])])
    if (user.role !== 'student') socket.join('staff:' + room)
    else {
      presence.set(key, (presence.get(key) ?? 0) + 1)
      io.to('staff:' + room).emit('student:online', user._id)
    }
    const sync = () =>
      exam
        ? socket.emit('examination:snapshot', exams.snapshot(exam, attempt))
        : socket.emit('market:snapshot', engines.has(room) ? snapshot(current(room).state) : null)
    sync()
    let last = 0,
      requests = 0
    socket.use(([event], next) => {
      if (Date.now() - last > 10000) {
        last = Date.now()
        requests = 0
      }
      if (++requests > 10 || event !== 'market:sync') {
        socket.disconnect()
        return
      }
      next()
    })
    socket.on('market:sync', sync)
    const expiry = setInterval(async () => {
      try {
        const u = await auth(token)
        check(u)
        await access(u, room)
      } catch {
        socket.disconnect()
      }
    }, 30000)
    socket.on('disconnect', () => {
      clearInterval(expiry)
      if (user.role !== 'student') return
      const n = (presence.get(key) ?? 1) - 1
      if (n) presence.set(key, n)
      else {
        presence.delete(key)
        io.to('staff:' + room).emit('student:offline', user._id)
      }
    })
  })
  const books = new Map<string, Map<string, Book>>()
  function accounts(e: Engine) {
    const run = e.state.id
    if (!books.has(run)) books.set(run, new Map())
    return books.get(run)!
  }
  const bookFor = (e: Engine, user: string) =>
    accounts(e).get(user) ?? account(e.state.id, user, e.state.room.capital)
  function broadcast(e: Engine, changes: Change[]) {
    for (const change of changes) {
      const { book, old } = change
      warnings(io, change)
      accounts(e).set(book.user, book)
      const channel = io.to(privateRoom(e.state.room._id, book.user))
      for (const [i, o] of book.orders.entries()) {
        if (old?.orders[i]?.status === o.status) continue
        if (!old?.orders[i]) channel.emit('order:created', o)
        if (o.status === 'filled') channel.emit('order:executed', o)
        if (o.status === 'cancelled') channel.emit('order:cancelled', o)
      }
      channel.emit('position:updated', book.positions)
      channel.emit('portfolio:updated', book)
    }
  }
  room.post('/reset-capital', staff, async (req, res) => {
    const user = z.uuid().parse(req.body.user),
      id = req.classroom._id
    check(req.body.confirm === true, 'Reset confirmation required', 400)
    await locked(id, async () => {
      const e = current(id)
      check(req.body.run === e.state.id && e.state.status !== 'ended', 'Choose the current session', 409)
      check(await Members.exists({ room: id, user }))
      const old = bookFor(e, user),
        archive = structuredClone(old)
      square(archive, e.state)
      const book = account(e.state.id, user, e.state.room.capital)
      await checkpoint(e, [{ old, archive, book }])
      await audit(req, 'capital.reset', user)
      io.to(privateRoom(id, user)).emit('teacher:announcement', {
        text: 'Your practice capital has been reset.',
      })
      res.json(true)
    })
  })
  room.get('/portfolio', (req, res) => {
    check(req.actor.role === 'student')
    res.json(bookFor(current(req.classroom._id), req.actor._id))
  })
  room.get('/trades', async (req, res) => {
    const run = z.uuid().parse(req.query.run),
      user = req.actor.role === 'student' ? req.actor._id : z.uuid().parse(req.query.user)
    check(await Runs.exists({ _id: run, room: req.classroom._id }))
    res.json(await Trades.find({ run, user }).sort({ createdAt: -1 }).skip(page(req)).limit(50))
  })
  room.post('/orders', limiter(80), async (req, res) => {
    const user = req.actor._id,
      id = req.classroom._id
    check(req.actor.role === 'student')
    await locked(id, async () => {
      const e = current(id),
        s = e.state
      const member = await Members.findOne({ room: id, user })
      check(member)
      const change = execute(bookFor(e, user), s, req.body, member.blocked)
      if (!change.duplicate) await checkpoint(e, [change])
      if (change.error) throw change.error
      res.json(change.book)
    })
  })
  async function settle(e: Engine) {
    const changes: Change[] = []
    for (const old of accounts(e).values()) {
      if (!old.positions.length && !old.orders.some((o) => o.status === 'pending')) continue
      const book = structuredClone(old)
      match(book, e.state)
      if (
        findings(book).length > 0 ||
        book.trades.length !== old.trades.length ||
        book.orders.some(
          (o, i) =>
            o.status !== old.orders[i]?.status ||
            o.activated !== old.orders[i]?.activated ||
            o.trigger !== old.orders[i]?.trigger
        ) ||
        book.equity.length !== old.equity.length ||
        e.state.status === 'ended'
      )
        changes.push({ book, old })
      else ((old.drawdown = book.drawdown), (old.peak = book.peak))
    }
    return changes
  }
  async function checkpoint(e: Engine, changes: Change[] = []) {
    const s = e.state
    const bars = tail(e.bars, e.persisted)
    await mongoose.connection.transaction(async (session) => {
      await Runs.updateOne(
        { _id: s.id },
        {
          room: s.room._id,
          status: s.status,
          seed: s.seed,
          open: s.open,
          events: s.events,
          settings: s.room,
        },
        { upsert: true, session }
      )
      await Checkpoints.updateOne({ _id: s.id }, { state: s }, { upsert: true, session })
      await Candles.updateOne({ run: s.id, seq: e.pack }, { bars }, { upsert: true, session })
      for (const change of changes) await persist({ ...change, room: s.room._id }, session)
    })
    e.pack++
    broadcast(e, changes)
    e.persisted = Math.floor(s.now / 5) * 5
    e.lastSave = performance.now()
  }
  async function recover() {
    await exams.recover()
    const seen = new Set<string>()
    for await (const run of Runs.find().sort({ createdAt: -1 }).lean().cursor()) {
      if (seen.has(run.room)) continue
      seen.add(run.room)
      const cp = await Checkpoints.findById(run._id).lean()
      if (!cp) continue
      const s = cp.state
      // A host restart may have discarded uncheckpointed ticks. Wait for the teacher.
      if (production && s.status === 'running') s.status = 'paused'
      const { bars } = market(
        s.id,
        s.room,
        Object.values(s.instruments).map((q) => q.stock),
        s.seed,
        s.open
      )
      let next = 0
      for await (const pack of Candles.find({ run: s.id }).sort({ seq: 1 }).lean().cursor()) {
        next = pack.seq + 1
        for (const [key, list] of Object.entries(pack.bars) as [string, Candle[]][]) {
          const a = bars[key]
          while (a.length && a.at(-1)!.time >= list[0].time) a.pop()
          a.push(...list)
        }
      }
      const e = createEngine(s, bars)
      e.pack = next
      e.persisted = Math.floor(s.now / 5) * 5
      engines.set(run.room, e)
      for (const p of await Portfolios.find({ run: s.id }).lean()) accounts(e).set(p.user, p.book)
    }
  }
  async function publish(e: Engine, from: number, force = false) {
    const s = e.state
    s.seq++
    if (s.status === 'ended') {
      const changes = await settle(e)
      if (changes.length) await checkpoint(e, changes)
    }
    if (force || performance.now() - e.lastSave > 10000 || s.status === 'ended') await checkpoint(e)
    const data = { ...snapshot(s), bars: tail(e.bars, Math.floor(from / 5) * 5) }
    io.to(s.room._id).emit('market:tick', data)
    io.to(s.room._id).emit('market:candle', { id: s.id, seq: s.seq, time: Math.floor(s.now / 5) * 5 })
  }
  async function step(e: Engine, steps: number) {
    const s = e.state,
      from = s.now
    const working = [...accounts(e).values()]
      .filter((b) => b.positions.length || b.orders.some((o) => o.status === 'pending'))
      .map((old) => ({ old, book: structuredClone(old) }))
    for (let i = 0; i < steps && s.status !== 'ended'; i++) {
      advance(s, e.bars)
      for (const { book } of working) match(book, s)
    }
    const changes = working.filter(
      ({ book, old }) =>
        findings(book).length > 0 ||
        book.trades.length !== old.trades.length ||
        book.orders.some(
          (o, i) =>
            o.status !== old.orders[i]?.status ||
            o.trigger !== old.orders[i]?.trigger ||
            o.activated !== old.orders[i]?.activated
        ) ||
        book.equity.length !== old.equity.length
    )
    if (changes.length) await checkpoint(e, changes)
    for (const { book, old } of working) {
      old.drawdown = book.drawdown
      old.peak = book.peak
      old.monitor = book.monitor
    }
    await publish(e, from, s.status === 'paused')
    if (s.status === 'ended') io.to(s.room._id).emit('market:ended', snapshot(s))
  }
  const timer = setInterval(() => {
    for (const [id, e] of engines) {
      if (
        e.state.status !== 'running' ||
        pending.has(id) ||
        performance.now() - e.clock < e.state.room.interval
      )
        continue
      pending.add(id)
      void locked(id, async () => {
        if (engines.get(id) !== e || e.state.status !== 'running') return
        const t = performance.now()
        e.debt += (t - e.clock) * e.state.speed
        e.clock = t
        const steps = Math.min(1200, Math.floor(e.debt / 250))
        e.debt -= steps * 250
        if (steps) await step(e, steps)
      })
        .catch(() => {
          e.state.status = 'paused'
          console.error('Simulation paused following a persistence error')
        })
        .finally(() => pending.delete(id))
    }
  }, 20)
  room.get('/market', (req, res) => {
    const e = engines.get(req.classroom._id)
    res.json(e ? snapshot(e.state) : null)
  })
  room.get('/history', (req, res) => {
    const e = current(req.classroom._id),
      k = ticker.parse(req.query.symbol)
    check(e.bars[k])
    res.json({ id: e.state.id, seq: e.state.seq, bars: e.bars[k] })
  })
  room.get('/runs', async (req, res) => {
    res.json(
      await Runs.find({ room: req.classroom._id })
        .select('createdAt status room settings.region')
        .sort({ createdAt: -1 })
        .skip(page(req))
        .limit(50)
    )
  })
  room.get('/scenarios', staff, async (req, res) => {
    res.json(await Scenarios.find({ room: req.classroom._id }))
  })
  room.post('/scenarios', staff, async (req, res) => {
    const config = scenario.parse(req.body),
      name = z.string().trim().min(1).max(50).parse(req.body.name)
    await Scenarios.updateOne({ room: req.classroom._id, name }, { config }, { upsert: true })
    await audit(req, 'scenario.saved', req.classroom._id)
    res.json(true)
  })
  async function start(r: Room, source?: string) {
    check(!r.archived, 'Classroom archived', 409)
    const original = source ? await Checkpoints.findById(source).lean() : null
    if (source) check(original && original.state.room._id === r._id && original.state.status === 'ended')
    const prev = original?.state
    const stocks = prev
      ? Object.values(prev.instruments).map((q) => q.stock)
      : await Stocks.find({ symbol: { $in: r.symbols } })
          .sort({ createdAt: 1 })
          .lean()
    const { state, bars } = market(randomUUID(), prev?.room ?? r, stocks, prev?.seed, prev?.open)
    if (prev) state.events = prev.events
    const e = createEngine(state, bars)
    await checkpoint(e)
    const prior = engines.get(r._id)
    if (prior) books.delete(prior.state.id)
    e.clock = performance.now()
    engines.set(r._id, e)
    io.to(r._id).emit('market:started', snapshot(state))
    io.to(r._id).emit('market:snapshot', snapshot(state))
    return e
  }
  room.post('/control', staff, async (req, res) => {
    const action = z
      .enum([
        'start',
        'pause',
        'resume',
        'end',
        'speed',
        'step',
        'scenario',
        'restart',
        'reset',
        'replay',
      ])
      .parse(req.body.action)
    const r = req.classroom,
      id = r._id
    await locked(id, async () => {
      if (action === 'start' || action === 'replay') {
        check(!busy(id), 'End active session first', 409)
        await start(r, action === 'replay' ? z.uuid().parse(req.body.run) : undefined)
      } else {
        const e = current(id),
          s = e.state
        if (action === 'restart' || action === 'reset') {
          check(req.body.confirm === true, 'Confirmation required', 400)
          s.status = 'ended'
          await publish(e, s.now, true)
          await start(r, action === 'restart' ? s.id : undefined)
        } else {
          check(s.status !== 'ended', 'Session ended', 409)
          if (action === 'step') {
            check(s.status === 'paused', 'Pause to step', 409)
            const period = z
              .number()
              .refine((x) => frames.includes(x))
              .default(60)
              .parse(req.body.frame)
            await step(e, Math.round(4 * (period - ((s.now - s.open) % period))))
          } else {
            if (action === 'pause') {
              check(s.status === 'running', 'Already paused', 409)
              s.status = 'paused'
            }
            if (action === 'resume') {
              check(s.status === 'paused', 'Already running', 409)
              s.status = 'running'
              e.clock = performance.now()
            }
            if (action === 'end') s.status = 'ended'
            if (action === 'speed') {
              s.speed = z
                .number()
                .refine((x) => speeds.includes(x))
                .parse(req.body.speed)
              e.clock = performance.now()
            }
            if (action === 'scenario') {
              const config = scenario.parse(req.body)
              check(
                config.symbol === '*' || s.instruments[config.symbol],
                'Select an assigned symbol',
                400
              )
              const zone = s.room.region?.zone ?? india.zone,
                day = civil(s.open * 1000, zone),
                at = config.start ? wall(day, config.start, zone) : s.now + 0.25
              const duration = config.end ? wall(day, config.end, zone) - at : config.duration
              check(at > s.now && at < s.close && duration >= 5, 'Check scenario time and duration', 400)
              s.events.push({ ...config, at, duration })
            }
            await publish(e, s.now, true)
            const event = {
              pause: 'paused',
              resume: 'resumed',
              end: 'ended',
              speed: 'speed',
              scenario: '',
            }[action]
            if (event) io.to(id).emit('market:' + event, snapshot(s))
          }
        }
      }
      await audit(req, 'market.' + action, id)
      res.json(snapshot(current(id).state))
    })
  })
  async function restrict(id: string, user: string) {
    await exams.restrict(id, user)
    await locked(id, async () => {
      const e = engines.get(id)
      if (!e || !busy(id)) return
      const old = bookFor(e, user),
        book = structuredClone(old)
      let changed = false
      for (const o of book.orders)
        if (o.status === 'pending' && !o.oco && o.reserve > 0) {
          cancel(book, o)
          changed = true
        }
      if (changed) await checkpoint(e, [{ old, book }])
    })
  }
  async function close() {
    clearInterval(timer)
    await exams.close()
    await io.close()
    for (const [id, e] of engines) await locked(id, () => checkpoint(e))
  }
  return {
    settingsUpdated: () => io.emit('settings:updated'),
    busy: (id: string) => busy(id) || exams.busy(id),
    revoke,
    recover,
    close,
    start,
    restrict,
  }
}
