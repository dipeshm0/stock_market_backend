import { randomUUID, randomInt } from 'node:crypto'
import mongoose, { Schema, type ClientSession } from 'mongoose'
import { z } from 'zod'
import type { Router } from 'express'
import type { Server } from 'socket.io'
import { configuration, type Attempt, type Config, type Status } from './contracts/exam'
import { account, type Book } from './contracts/book'
import { metrics } from './contracts/metrics'
import { ticker, type Room, type Stock, type User } from './contracts/contracts'
import { study, drawing } from './contracts/analysis'
import { india } from './contracts/region'
import { check, staff, page, limiter } from './security'
import { Audit, Members, Stocks, Rooms, Users, table } from './db'
import { advance, market, quotes, snapshot } from './market'
import { findings } from './behaviour'
import { Mistakes, persist, Portfolios, type Change } from './books'
import { match, mark, square, cancel } from './exchange'
import { execute } from './orders'
import { grade } from './grading'
import { warnings } from './insights'

type Exam = {
  _id: string
  room: string
  status: Status
  config: Config
  version: number
  published: boolean
  endingBy?: string
  elapsed: number
  since: number
  seed: number
  open: number
  session: Room
  stocks: Stock[]
}
const mixed = Schema.Types.Mixed
export const Exams = table<Exam>('Examination', {
  room: { type: String, index: true },
  status: { type: String, index: true },
  config: mixed,
  version: Number,
  published: Boolean,
  endingBy: String,
  elapsed: Number,
  since: Number,
  seed: Number,
  open: Number,
  session: mixed,
  stocks: [mixed],
})
export const Attempts = table<Attempt>(
  'ExaminationAttempt',
  {
    exam: String,
    user: { type: String, index: true },
    number: Number,
    state: String,
    started: String,
    step: Number,
    finished: String,
    summary: mixed,
    score: mixed,
    feedback: String,
    override: mixed,
    preferences: mixed,
  },
  [['exam', 'user', 'number']]
)
type Player = { a: Attempt; book: Book }
type Game = ReturnType<typeof market> & { doc: Exam; players: Map<string, Player>; step: number }
type Lock = <T>(id: string, job: () => Promise<T>) => Promise<T>
export const elapsed = (d: Pick<Exam, 'elapsed' | 'status' | 'since'>, now = Date.now()) =>
  d.elapsed + (d.status === 'ACTIVE' ? Math.max(0, now - d.since) : 0)
const duration = (d: Exam) => d.config.duration * 60000
const assigned = (d: Exam, user: string) => !d.config.students.length || d.config.students.includes(user)
const visible = (d: Exam) =>
  d.config.visibility === 'Immediate' || (d.published && d.config.visibility === 'Published')
const audit = async (actor: string, subject: string, action: string, session: ClientSession) => {
  await Audit.create([{ actor, subject, action: 'exam.' + action }], { session })
}

export function examinations(router: Router, io: Server, locked: Lock, ready: () => boolean) {
  const dirty = new Set<string>()
  const games = new Map<string, Game>(),
    schedule = new Map<string, number>(),
    pending = new Set<string>()
  const exclusive = <T>(id: string, job: () => Promise<T>) =>
    locked('exam:' + id, async () => {
      if (dirty.has(id)) {
        const d = await load(id)
        if (['ACTIVE', 'PAUSED'].includes(d.status)) {
          const game = await restore(d)
          await update(game)
          io.to('exam:' + id).emit('examination:snapshot', snapshot(game.state))
        } else games.delete(id)
        dirty.delete(id)
      }
      return job()
    })
  async function load(id: string, room?: string, user?: User) {
    const d = await Exams.findOne({ _id: z.uuid().parse(id), ...(room && { room }) }).lean()
    check(d, 'Examination not found', 404)
    if (user?.role === 'student')
      check(d.status !== 'DRAFT' && (d.status !== 'ARCHIVED' || !!d.session) && assigned(d, user._id))
    return d
  }
  async function validate(room: Room, body: unknown) {
    const c = configuration.parse(body)
    check(
      !room.archived && c.symbols.every((x) => room.symbols.includes(x)),
      'Select classroom stocks',
      400
    )
    check(
      !c.students.length ||
        (await Members.countDocuments({ room: room._id, user: { $in: c.students } })) ===
          c.students.length,
      'Assign enrolled students only',
      400
    )
    return c
  }
  function notify(d: Exam, event: string, body: object = {}, student?: string) {
    let target = io.to('staff:' + d.room)
    if (student) target = target.to(d.room + ':' + student)
    else if (d.config.students.length)
      for (const uid of d.config.students) target = target.to(d.room + ':' + uid)
    else target = target.to(d.room)
    target.emit('examination:' + event, { exam: d._id, ...body })
  }
  async function transition(d: Exam, patch: Partial<Exam>, actor: string, event: string) {
    await mongoose.connection.transaction(async (session) => {
      const result = await Exams.updateOne(
        { _id: d._id, status: d.status },
        { $set: patch },
        { session }
      )
      check(result.matchedCount, 'Status changed', 409)
      await audit(actor, d._id, event, session)
    })
    Object.assign(d, patch)
    schedule.delete(d._id)
    if (d.status === 'SCHEDULED') schedule.set(d._id, Date.parse(d.config.scheduled!))
    if (
      d.status !== 'DRAFT' &&
      event !== 'archived' &&
      !(event === 'results-published' && !visible(d))
    ) {
      const server = Date.now()
      notify(d, event, {
        status: d.status,
        server,
        remaining: Math.max(0, duration(d) - elapsed(d, server)),
      })
    }
  }
  async function launch(d: Exam, actor: string) {
    check(['DRAFT', 'SCHEDULED'].includes(d.status), 'Examination already started', 409)
    const room = await Rooms.findById(d.room).lean().orFail()
    const c = await validate(room, d.config)
    const region = { ...(room.region ?? india), currency: c.currency }
    if (c.currency !== (room.region ?? india).currency)
      region.locale = c.currency === 'INR' ? 'en-IN' : 'en-US'
    if (c.currency === 'JPY') {
      region.tick = Math.max(100, Math.round((region.tick ?? 100) / 100) * 100)
    }
    const session: Room = {
      ...room,
      region,
      brokerage: c.currency === 'JPY' ? Math.round(room.brokerage / 100) * 100 : room.brokerage,
      capital: c.capital,
      maxLoss: Math.max(1, Math.ceil((c.capital * c.rules.lossPct) / 100)),
      short: c.short,
      symbols: c.symbols,
      maxTrades: c.maxTrades,
      rules: c.rules,
    }
    const stocks = await Stocks.find({ symbol: { $in: c.symbols } })
      .sort({ symbol: 1 })
      .lean()
    check(stocks.length === c.symbols.length, 'Stock no longer available', 409)
    const seed = randomInt(1, 2147483647)
    const initial = market(d._id, session, stocks, seed)
    const { open, close, breaks } = initial.state
    check(
      close - open - (breaks ?? []).reduce((t, [a, b]) => t + b - a, 0) >= c.duration * 60,
      'Duration exceeds available market hours',
      400
    )
    await transition(
      d,
      {
        session,
        stocks: Object.values(initial.state.instruments).map((q) => q.stock),
        seed,
        open,
        status: 'ACTIVE',
        elapsed: 0,
        since: Date.now(),
      },
      actor,
      'started'
    )
    attach(d, initial)
  }
  function attach(d: Exam, engine: ReturnType<typeof market>) {
    const game: Game = { ...engine, players: new Map(), step: 0, doc: d }
    game.state.exam = d._id
    game.state.events = [{ ...d.config.scenario, at: d.open + 0.25 }]
    game.state.status = d.status === 'PAUSED' ? 'paused' : 'running'
    games.set(d._id, game)
    return game
  }
  function current(id: string) {
    const g = games.get(id)
    check(g, 'Examination is closed', 409)
    return g
  }
  function summary(g: Game, book: Book) {
    return metrics(book, g.state.room, quotes(g.state), 1)
  }
  function send(g: Game, p: Player, change: Change) {
    warnings(io, change)
    io.to('attempt:' + p.a._id).emit('examination:portfolio', change.book)
    io.to('staff:' + g.doc.room).emit('examination:participant-updated', {
      exam: g.doc._id,
      user: p.a.user,
    })
  }
  async function commit(g: Game, p: Player, change: Change, finish?: Partial<Attempt>, actor?: string) {
    const updates = { step: g.step, ...finish }
    try {
      await mongoose.connection.transaction(async (session) => {
        const result = await Attempts.updateOne(
          { _id: p.a._id, state: 'Trading', step: p.a.step },
          updates,
          { session }
        )
        check(result.matchedCount, 'Attempt already updated', 409)
        await persist({ ...change, room: g.doc.room, exam: g.doc._id }, session)
        if (finish) await audit(actor ?? 'timer', p.a._id, 'submit.' + finish.state, session)
      })
    } catch (e) {
      dirty.add(g.doc._id)
      throw e
    }
    p.book = change.book
    Object.assign(p.a, updates)
    send(g, p, change)
  }
  async function finish(g: Game, p: Player, actor: string, expired = false) {
    const c = g.doc.config,
      book = structuredClone(p.book)
    if (c.square) square(book, g.state)
    else for (const o of book.orders) if (o.status === 'pending') cancel(book, o)
    mark(book, g.state, true)
    const v = summary(g, book)
    const state = expired && !c.autoSubmit ? 'Sealed' : 'Submitted'
    await commit(
      g,
      p,
      { book, old: p.book },
      { state, finished: new Date().toISOString(), summary: v, score: grade(c, book, v) },
      actor
    )
    g.players.delete(p.a._id)
    notify(g.doc, 'submitted', { attempt: p.a._id, state }, p.a.user)
    io.in('attempt:' + p.a._id).socketsLeave('exam:' + g.doc._id)
  }
  async function end(g: Game, actor: string, expired = false) {
    // Persist the teacher's cutoff before the first individual settlement. During
    // recovery only the unfinished attempts are replayed to this same quote.
    if (!expired && !g.doc.endingBy) {
      await transition(
        g.doc,
        { endingBy: actor, status: 'PAUSED', elapsed: g.step * 250 },
        actor,
        'paused'
      )
      g.state.status = 'paused'
    }
    for (const p of g.players.values()) await finish(g, p, actor, expired)
    await transition(
      g.doc,
      { status: 'COMPLETED', elapsed: Math.min(duration(g.doc), elapsed(g.doc)) },
      actor,
      'ended'
    )
    games.delete(g.doc._id)
  }
  async function update(g: Game, now = Date.now()) {
    const d = g.doc,
      ms = elapsed(d, now),
      target = Math.floor(Math.min(ms, duration(d)) / 250)
    const before = g.state.now
    const work = Array.from(g.players.values())
      .filter(
        (p) =>
          p.a.step < target &&
          (p.book.positions.length || p.book.orders.some((o) => o.status === 'pending'))
      )
      .map((p) => ({ p, book: structuredClone(p.book) }))
    while (g.step < target) {
      g.step++
      advance(g.state, g.bars)
      for (const { p, book } of work)
        if (g.step > p.a.step && g.state.status !== 'ended') match(book, g.state)
    }
    for (const { p, book } of work) {
      const old = p.book
      if (
        findings(book).length ||
        book.trades.length !== old.trades.length ||
        book.equity.length !== old.equity.length ||
        book.orders.some(
          (o, i) =>
            o.status !== old.orders[i]?.status ||
            o.trigger !== old.orders[i]?.trigger ||
            o.activated !== old.orders[i]?.activated
        )
      )
        await commit(g, p, { old, book })
      else p.book = book
    }
    if (d.endingBy) {
      await end(g, d.endingBy)
      return
    }
    if (ms >= duration(d)) {
      await end(g, 'timer', true)
      return
    }
    if (before !== g.state.now) {
      g.state.seq++
      const bars = Object.fromEntries(
        Object.entries(g.bars).map(([symbol, list]) => [
          symbol,
          list.slice(-Math.ceil((g.state.now - before) / 5) - 1),
        ])
      )
      io.to('exam:' + d._id).emit('examination:tick', { ...snapshot(g.state), bars })
    }
  }
  async function restore(d: Exam) {
    const g = attach(d, market(d._id, d.session, d.stocks, d.seed, d.open))
    const attempts = await Attempts.find({ exam: d._id, state: 'Trading' }).select('-preferences').lean()
    const books = await Portfolios.find({ exam: d._id, run: { $in: attempts.map((a) => a._id) } }).lean()
    for (const a of attempts) {
      const book = books.find((x) => x.run === a._id)?.book
      check(book, 'Missing examination portfolio', 503)
      g.players.set(a._id, { a, book })
    }
    return g
  }
  async function recover() {
    for (const d of await Exams.find({ status: { $in: ['SCHEDULED', 'ACTIVE', 'PAUSED'] } }).lean()) {
      if (d.status === 'SCHEDULED') {
        schedule.set(d._id, Date.parse(d.config.scheduled!))
        continue
      }
      await update(await restore(d))
    }
  }
  const timer = setInterval(() => {
    if (!ready()) return
    const due = Array.from(schedule)
      .filter(([, t]) => t <= Date.now())
      .map(([id]) => id)
    for (const id of [...due, ...games.keys()]) {
      const doc = games.get(id)?.doc
      if (pending.has(id) || (!dirty.has(id) && doc?.status === 'PAUSED' && !doc.endingBy)) continue
      pending.add(id)
      void exclusive(id, async () => {
        const g = games.get(id)
        if (g) await update(g)
        else if ((schedule.get(id) ?? Infinity) <= Date.now()) await launch(await load(id), 'timer')
      })
        .catch(() => {
          if (schedule.has(id)) schedule.set(id, Date.now() + 30000)
          console.error('Examination update failed. Retrying from durable state.')
        })
        .finally(() => pending.delete(id))
    }
  }, 500)

  async function describe(d: Exam, user: User, loaded?: Attempt[]) {
    const student = user.role === 'student',
      now = Date.now(),
      { students, scenario, ...config } = d.config
    const attempts =
      loaded ??
      (student
        ? await Attempts.find({ exam: d._id, user: user._id })
            .select('-preferences')
            .sort({ number: -1 })
            .lean()
        : [])
    return {
      ...config,
      ...(student ? {} : { students, scenario }),
      ...(!d.config.hidden ? { visibleKind: scenario.kind } : {}),
      id: d._id,
      status: d.status,
      server: now,
      remaining: Math.max(0, duration(d) - elapsed(d, now)),
      published: d.published,
      market: d.session,
      attempts: attempts.map((a) =>
        visible(d) && a.state === 'Submitted'
          ? a
          : { _id: a._id, number: a.number, state: a.state, started: a.started, finished: a.finished }
      ),
    }
  }
  router.get('/exams', async (req, res) => {
    const mine =
      req.actor.role === 'student'
        ? {
            status: { $ne: 'DRAFT' as const },
            $and: [{ $or: [{ status: { $ne: 'ARCHIVED' as const } }, { session: { $exists: true } }] }],
            $or: [{ 'config.students': req.actor._id }, { 'config.students': { $size: 0 } }],
          }
        : {}
    const docs = await Exams.find({ room: req.classroom._id, ...mine })
      .sort({ createdAt: -1, _id: 1 })
      .skip(page(req))
      .limit(50)
      .lean()
    const attempts =
      req.actor.role === 'student'
        ? await Attempts.find({ exam: { $in: docs.map((d) => d._id) }, user: req.actor._id })
            .select('-preferences')
            .sort({ number: -1 })
            .lean()
        : []
    res.json(
      await Promise.all(
        docs.map((d) =>
          describe(
            d,
            req.actor,
            attempts.filter((a) => a.exam === d._id)
          )
        )
      )
    )
  })
  router.get('/exams/:eid', async (req, res) => {
    const d = await load(String(req.params.eid), req.classroom._id, req.actor)
    res.json(await describe(d, req.actor))
  })
  async function create(room: string, config: Config, actor: string) {
    const id = randomUUID()
    await mongoose.connection.transaction(async (session) => {
      await Exams.create(
        [{ _id: id, room, status: 'DRAFT', config, version: 1, elapsed: 0, published: false }],
        { session }
      )
      await audit(actor, id, 'created', session)
    })
    return { id }
  }
  router.post('/exams', staff, async (req, res) => {
    res
      .status(201)
      .json(await create(req.classroom._id, await validate(req.classroom, req.body), req.actor._id))
  })
  router.put('/exams/:eid', staff, async (req, res) => {
    const id = z.uuid().parse(String(req.params.eid))
    await exclusive(id, async () => {
      const d = await load(id, req.classroom._id)
      check(['DRAFT', 'SCHEDULED'].includes(d.status), 'Configuration frozen', 409)
      const config = await validate(req.classroom, req.body)
      if (d.status === 'SCHEDULED')
        check(
          config.scheduled && Date.parse(config.scheduled) > Date.now(),
          'Select a future start',
          400
        )
      await transition(d, { config }, req.actor._id, 'edited')
      res.json(true)
    })
  })
  router.post('/exams/:eid/control', staff, async (req, res) => {
    const id = z.uuid().parse(String(req.params.eid)),
      actor = req.actor._id
    const { action, text, confirm } = z
      .object({
        action: z.enum([
          'schedule',
          'start',
          'pause',
          'resume',
          'end',
          'publish',
          'archive',
          'duplicate',
          'announce',
        ]),
        text: z.string().trim().min(1).max(500).optional(),
        confirm: z.boolean().optional(),
      })
      .strict()
      .parse(req.body)
    await exclusive(id, async () => {
      let d: Exam = await load(id, req.classroom._id)
      const g = games.get(id)
      if (g) {
        await update(g)
        d = g.doc
      }
      if (action === 'duplicate') {
        res
          .status(201)
          .json(
            await create(
              d.room,
              { ...d.config, title: (d.config.title + ' copy').slice(0, 120), scheduled: null },
              actor
            )
          )
        return
      }
      if (action === 'schedule') {
        check(
          d.status === 'DRAFT' && d.config.scheduled && Date.parse(d.config.scheduled) > Date.now(),
          'Schedule a draft for a future time',
          409
        )
        await transition(d, { status: 'SCHEDULED' }, actor, 'scheduled')
      } else if (action === 'start') await launch(d, actor)
      else if (action === 'pause' || action === 'resume') {
        const pause = action === 'pause'
        check(g && d.status === (pause ? 'ACTIVE' : 'PAUSED'), 'Invalid transition', 409)
        await transition(
          d,
          { status: pause ? 'PAUSED' : 'ACTIVE', elapsed: elapsed(d), since: Date.now() },
          actor,
          pause ? 'paused' : 'resumed'
        )
        g.state.status = pause ? 'paused' : 'running'
        io.to('exam:' + id).emit('examination:snapshot', snapshot(g.state))
      } else if (action === 'end') {
        check(g && confirm && games.has(id), 'Confirm ending an active examination', 409)
        await end(g, actor)
      } else if (action === 'publish') {
        check(
          d.status === 'COMPLETED' && !(await Attempts.exists({ exam: id, state: 'Sealed' })),
          'Collect all submissions before publishing',
          409
        )
        await transition(d, { status: 'RESULTS_PUBLISHED', published: true }, actor, 'results-published')
      } else if (action === 'announce') {
        check(g && text, 'Enter a message during an examination', 400)
        await Audit.create({ actor, action: 'exam.announcement ' + text, subject: id })
        notify(d, 'announcement', { text })
      } else {
        check(
          ['DRAFT', 'SCHEDULED', 'COMPLETED', 'RESULTS_PUBLISHED'].includes(d.status) &&
            !(await Attempts.exists({ exam: id, state: 'Sealed' })),
          'Finish submissions first',
          409
        )
        await transition(d, { status: 'ARCHIVED' }, actor, 'archived')
      }
      res.json(true)
    })
  })
  router.post('/exams/:eid/begin', async (req, res) => {
    const id = z.uuid().parse(String(req.params.eid)),
      user = req.actor._id
    const { confirm, number } = z
      .object({ confirm: z.literal(true), number: z.int().positive() })
      .strict()
      .parse(req.body)
    check(req.actor.role === 'student' && confirm)
    await exclusive(id, async () => {
      const d = await load(id, req.classroom._id, req.actor)
      const g = current(id)
      await update(g)
      check(
        d.status === 'ACTIVE' && games.has(id) && elapsed(d) < duration(d),
        'Examination unavailable',
        409
      )
      check(await Members.exists({ room: d.room, user, blocked: { $ne: true } }))
      const last = await Attempts.findOne({ exam: id, user }).sort({ number: -1 }).lean()
      if (last?.state === 'Trading') {
        res.json({ attempt: last._id })
        return
      }
      check(
        number === (last?.number ?? 0) + 1 && number <= d.config.maxAttempts,
        'Attempt unavailable',
        409
      )
      const a: Attempt = {
        _id: randomUUID(),
        user,
        exam: id,
        number,
        state: 'Trading',
        started: new Date().toISOString(),
        step: g.step,
      }
      const book = account(a._id, user, d.config.capital)
      await mongoose.connection.transaction(async (session) => {
        await Attempts.create([a], { session })
        await persist({ book, room: d.room, exam: id }, session)
        await audit(user, a._id, 'began', session)
      })
      g.players.set(a._id, { a, book })
      io.to('staff:' + d.room).emit('examination:participant-updated', { exam: id, user })
      res.status(201).json({ attempt: a._id })
    })
  })

  const prefix = '/exams/:eid/attempts/:aid'
  async function authorize(room: string, eid: string, aid: string, user: User) {
    const d = await load(eid, room, user)
    const a = await Attempts.findOne({
      _id: z.uuid().parse(aid),
      exam: d._id,
      ...(user.role === 'student' && { user: user._id }),
    }).lean()
    check(a, 'Attempt not found', 404)
    return { a, d }
  }
  async function authorizeSocket(user: User, room: string, eid: string, aid: string) {
    const { a } = await authorize(room, eid, aid, user)
    check(user.role === 'student' && a.state === 'Trading' && current(eid).players.has(aid))
  }
  router.post(prefix + '/submit', async (req, res) => {
    const eid = z.uuid().parse(String(req.params.eid)),
      aid = z.uuid().parse(String(req.params.aid))
    z.object({ confirm: z.literal(true) })
      .strict()
      .parse(req.body)
    await exclusive(eid, async () => {
      const { a, d } = await authorize(req.classroom._id, eid, aid, req.actor)
      if (a.state === 'Trading') {
        const g = current(eid)
        await update(g)
        const p = g.players.get(aid)
        if (p) await finish(g, p, req.actor._id)
      }
      const sealed = await Attempts.findOne({ _id: aid, state: 'Sealed' })
      if (sealed) {
        await mongoose.connection.transaction(async (session) => {
          const change = await Attempts.updateOne(
            { _id: aid, state: 'Sealed' },
            { state: 'Submitted' },
            { session }
          )
          if (change.modifiedCount) await audit(req.actor._id, aid, 'collected', session)
        })
        notify(d, 'submitted', { attempt: aid, state: 'Submitted' }, a.user)
      }
      res.json(true)
    })
  })
  router.get(prefix + '/portfolio', async (req, res) => {
    const { a } = await authorize(
      req.classroom._id,
      String(req.params.eid),
      String(req.params.aid),
      req.actor
    )
    check(a.state === 'Trading')
    res.json(current(a.exam).players.get(a._id)?.book)
  })
  router.get(prefix + '/history', async (req, res) => {
    const { a } = await authorize(
      req.classroom._id,
      String(req.params.eid),
      String(req.params.aid),
      req.actor
    )
    check(a.state === 'Trading')
    const g = current(a.exam),
      symbol = ticker.parse(req.query.symbol)
    check(g.bars[symbol])
    res.json({ id: a._id, seq: g.state.seq, bars: g.bars[symbol] })
  })
  router.post(prefix + '/orders', limiter(80), async (req, res) => {
    const eid = z.uuid().parse(String(req.params.eid))
    check(req.actor.role === 'student')
    await exclusive(eid, async () => {
      const { a, d } = await authorize(req.classroom._id, eid, String(req.params.aid), req.actor)
      const g = current(eid),
        member = await Members.findOne({ room: d.room, user: a.user })
      check(member)
      await update(g)
      const p = g.players.get(a._id)
      check(
        p && d.status === 'ACTIVE' && elapsed(d) < duration(d),
        'Examination is paused or closed',
        409
      )
      const change = execute(p.book, g.state, req.body, member.blocked, d.config.orderTypes)
      if (!change.duplicate) await commit(g, p, change)
      if (change.error) throw change.error
      res.json(change.book)
    })
  })
  for (const path of ['studies', 'watchlist', 'drawings'] as const) {
    router
      .route(prefix + '/' + path)
      .get(async (req, res) => {
        const { a, d } = await authorize(
          req.classroom._id,
          String(req.params.eid),
          String(req.params.aid),
          req.actor
        )
        check(a.state === 'Trading')
        const k = path === 'drawings' ? ticker.parse(req.query.symbol) : path
        if (path === 'drawings') check(d.config.symbols.includes(k))
        const prefs = (a as Attempt & { preferences?: Record<string, unknown> }).preferences
        res.json(prefs?.[k] ?? [])
      })
      .put(async (req, res) => {
        const { a, d } = await authorize(
          req.classroom._id,
          String(req.params.eid),
          String(req.params.aid),
          req.actor
        )
        check(a.state === 'Trading' && req.actor.role === 'student')
        const k = path === 'drawings' ? ticker.parse(req.query.symbol) : path
        if (path === 'drawings') check(d.config.symbols.includes(k))
        const data =
          path === 'watchlist'
            ? z
                .array(ticker.refine((x) => d.config.symbols.includes(x)))
                .max(50)
                .parse(req.body)
            : path === 'studies'
              ? z
                  .array(study.refine((x) => d.config.indicators.includes(x.name), 'Indicator disabled'))
                  .max(16)
                  .parse(req.body)
              : z.array(drawing).max(100).parse(req.body)
        await Attempts.updateOne(
          { _id: a._id, state: 'Trading' },
          { $set: { ['preferences.' + k]: data } }
        )
        res.json(true)
      })
  }
  router.get('/exams/:eid/monitor', staff, async (req, res) => {
    const d = await load(String(req.params.eid), req.classroom._id),
      g = games.get(d._id)
    const attempts = await Attempts.find({ exam: d._id })
      .select('-preferences')
      .sort({ createdAt: 1, _id: 1 })
      .skip(page(req))
      .limit(50)
      .lean()
    const users = await Users.find({ _id: { $in: attempts.map((a) => a.user) } })
      .select('name')
      .lean()
    const books = await Portfolios.find({ exam: d._id, run: { $in: attempts.map((a) => a._id) } })
      .select('run book.monitor book.positions')
      .lean()
    res.json(
      attempts.map((a) => {
        const p = g?.players.get(a._id),
          b = p?.book ?? books.find((x) => x.run === a._id)?.book
        const v = p && g ? summary(g, p.book) : a.summary
        return {
          ...a,
          name: users.find((u) => u._id === a.user)?.name,
          online: !!io.sockets.adapter.rooms.get('attempt:' + a._id)?.size,
          open: b?.positions.length ?? 0,
          entries: b?.monitor?.entries ?? 0,
          violations: b?.monitor?.violations.length ?? 0,
          summary: v,
          score: a.score ?? (v && p && grade(d.config, p.book, v)),
        }
      })
    )
  })
  router.get(prefix, async (req, res) => {
    const { a, d } = await authorize(
      req.classroom._id,
      String(req.params.eid),
      String(req.params.aid),
      req.actor
    )
    check(req.actor.role !== 'student' || (visible(d) && a.state === 'Submitted'))
    const p = games.get(d._id)?.players.get(a._id)
    const book = p?.book ?? (await Portfolios.findOne({ run: a._id, user: a.user }).lean().orFail()).book
    const flags = await Mistakes.find({ room: d.room, attempt: a._id }).sort({ time: 1 }).lean()
    const student = await Users.findById(a.user).select('name')
    res.json({ attempt: a, book, flags, name: student?.name })
  })
  router.patch(prefix, staff, async (req, res) => {
    const data = z
      .object({
        feedback: z.string().trim().max(2000),
        override: z
          .object({ marks: z.int().min(0).max(100), reason: z.string().trim().min(1).max(500) })
          .strict()
          .optional(),
      })
      .strict()
      .parse(req.body)
    const eid = z.uuid().parse(String(req.params.eid))
    await exclusive(eid, async () => {
      const { a, d } = await authorize(req.classroom._id, eid, String(req.params.aid), req.actor)
      check(d.status !== 'ARCHIVED' && a.state === 'Submitted', 'Review a submitted attempt', 409)
      await mongoose.connection.transaction(async (session) => {
        await Attempts.updateOne({ _id: a._id }, data, { session })
        await audit(
          req.actor._id,
          a._id,
          data.override
            ? 'override ' +
                JSON.stringify({ previous: a.override?.marks ?? a.score?.total, ...data.override })
            : 'feedback',
          session
        )
      })
      if (visible(d)) notify(d, 'participant-updated', { attempt: a._id }, a.user)
      res.json(true)
    })
  })
  return {
    recover,
    authorizeSocket,
    restrict: async (room: string, user: string) => {
      for (const [id, game] of games) {
        if (game.doc.room !== room) continue
        await exclusive(id, async () => {
          const g = games.get(id)
          if (!g) return
          const p = Array.from(g.players.values()).find((player) => player.a.user === user)
          if (!p) return
          const book = structuredClone(p.book)
          const entries = book.orders.filter((o) => o.status === 'pending' && !o.oco && o.reserve > 0)
          if (!entries.length) return
          for (const o of entries) cancel(book, o)
          await commit(g, p, { old: p.book, book })
        })
      }
    },
    snapshot: (eid: string, aid: string) => {
      const g = games.get(eid)
      return g?.players.has(aid) ? snapshot(g.state) : null
    },
    busy: (room: string) => Array.from(games.values()).some((g) => g.doc.room === room),
    close: async () => {
      clearInterval(timer)
      for (const id of games.keys())
        await exclusive(id, async () => {
          if (games.has(id)) await update(current(id))
        })
    },
  }
}
