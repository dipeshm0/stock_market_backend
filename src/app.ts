import { env, secureSessionCookies, usePartitionedSession } from './config'
import { validHours, profile as marketProfile } from './contracts/region'
import { rules } from './contracts/rules'
import { accounts } from './accounts'
import { preferences } from './preferences'
import { runtime } from './runtime'
import express from 'express'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import helmet from 'helmet'
import cookies from 'cookie-parser'
import * as argon2 from '@node-rs/argon2'
import mongoose from 'mongoose'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import {
  type Room,
  branding,
  classInput,
  email,
  password,
  stockInput,
  name,
} from './contracts/contracts'
import { production, Settings, Users, Rooms, Members, Sessions, Stocks, Audit } from './db'
import {
  errors,
  hash,
  digest,
  secret,
  profile,
  limiter,
  check,
  authenticated,
  staff,
  admin,
  classroom,
  origin,
  audit,
  page,
  publicFields,
} from './security'

function sessionCookie(req: express.Request): express.CookieOptions {
  const crossSite = usePartitionedSession(req.headers.origin, req.get('Sec-Fetch-Site'))
  return {
    httpOnly: true,
    secure: secureSessionCookies,
    sameSite: crossSite ? 'none' : 'strict',
    partitioned: crossSite,
    path: '/',
  }
}

export function application(ready: () => boolean = () => true) {
  const app = express(),
    server = createServer(app),
    api = express.Router()
  app.set('trust proxy', env.TRUST_PROXY_HOPS ?? (production ? 1 : false))
  app.disable('x-powered-by')
  app.use(helmet(), origin, limiter(600), express.json({ limit: '800kb' }))
  app.use(cookies())
  app.get('/health', (_, res) => {
    const ok = ready()
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'unavailable' })
  })
  api.use((_, res, next) => {
    if (ready()) return next()
    res
      .set('Retry-After', '5')
      .status(503)
      .json({ error: 'Waiting for the database. Retrying automatically.' })
  })
  app.use('/api', api)
  const room = express.Router({ mergeParams: true })
  const live = runtime(server, room, ready)
  preferences(room)
  const { revoke, busy } = live
  api.get('/settings', async (_, res) => {
    res.json(await Settings.findById('institute'))
  })
  const attempts = limiter(25, 15 * 60000, true)
  api.post('/login', attempts, async (req, res) => {
    const data = z.object({ email, password: z.string().max(128) }).parse(req.body)
    const u = await Users.findOne({ email: data.email, deletedAt: null })
    const valid = u
      ? await argon2.verify(u.hash, data.password)
      : await hash(data.password).then(() => false)
    check(valid && u?.active, 'Invalid email or password', 401)
    const token = secret(),
      age = 8 * 3600000
    await Sessions.create({
      _id: digest(token),
      user: u._id,
      version: u.version,
      expires: new Date(Date.now() + age),
      kind: 'login',
    })
    res.cookie('sid', token, { ...sessionCookie(req), maxAge: age })
    res.json({ user: profile(u), csrf: digest('csrf:' + token) })
  })
  api.post('/reset', attempts, async (req, res) => {
    const data = z.object({ token: z.string().length(43), password }).parse(req.body)
    const session = await Sessions.findOneAndDelete({
      _id: digest(data.token),
      kind: 'reset',
      expires: { $gt: new Date() },
    })
    check(session, 'Invalid or expired token', 400)
    const result = await Users.updateOne(
      { _id: session.user, version: session.version },
      { $set: { hash: await hash(data.password) }, $inc: { version: 1 } }
    )
    check(result.modifiedCount, 'Expired token', 400)
    revoke(session.user)
    res.json(true)
  })
  api.use(authenticated)
  api.get('/me', (req, res) => {
    res.json({ user: profile(req.actor), csrf: req.csrf })
  })
  api.post('/logout', async (req, res) => {
    await Sessions.deleteOne({ _id: digest(req.cookies.sid) })
    revoke(req.actor._id)
    res.clearCookie('sid', sessionCookie(req)).json(true)
  })
  api.post('/password', attempts, async (req, res) => {
    const data = z.object({ current: password, password }).parse(req.body),
      u = await Users.findById(req.actor._id).orFail()
    check(await argon2.verify(u.hash, data.current), 'Incorrect password')
    await Users.updateOne(
      { _id: u._id, version: u.version },
      { $set: { hash: await hash(data.password) }, $inc: { version: 1 } }
    )
    await audit(req, 'password.changed')
    revoke(u._id)
    res.clearCookie('sid', sessionCookie(req)).json(true)
  })
  api.put('/settings', admin, async (req, res) => {
    const data = branding.parse(req.body)
    if (data.region) {
      check(
        validHours({ ...data.region, region: data.region, capital: data.capital }),
        'Check session hours, breaks and currency precision',
        400
      )
      check(
        (await Stocks.countDocuments({ symbol: { $in: data.region.symbols } })) ===
          data.region.symbols.length,
        'Select valid symbols',
        400
      )
    }
    for (const url of [data.logo, data.favicon])
      if (url) {
        const b = Buffer.from(url.split(',')[1], 'base64')
        check(
          b.length <= 260000 &&
            ((url.startsWith('data:image/png;') && b.toString('hex', 0, 8) === '89504e470d0a1a0a') ||
              (url.startsWith('data:image/jpeg;') && b.toString('hex', 0, 3) === 'ffd8ff') ||
              (url.startsWith('data:image/webp;') && b.toString('ascii', 8, 12) === 'WEBP')),
          'Invalid image',
          400
        )
      }
    await Settings.updateOne({ _id: 'institute' }, data)
    live.settingsUpdated()
    await audit(req, 'settings.updated')
    res.json(true)
  })
  api.get('/audit', admin, async (req, res) => {
    res.json(await Audit.find().sort({ createdAt: -1 }).skip(page(req)).limit(50))
  })
  api.use('/users', accounts(live))
  api.get('/stocks', staff, async (_, res) => {
    res.json(await Stocks.find())
  })
  api.put('/stocks', admin, async (req, res) => {
    const s = stockInput.parse(req.body)
    await Stocks.updateOne({ symbol: s.symbol }, s, { upsert: true })
    await audit(req, 'stock.saved', s.symbol)
    res.json(true)
  })
  api.get('/rooms', async (req, res) => {
    const u = req.actor
    res.json(
      await Rooms.find(
        u.role === 'admin'
          ? {}
          : u.role === 'teacher'
            ? { teacher: u._id }
            : { archived: false, _id: { $in: await Members.distinct('room', { user: u._id }) } }
      )
    )
  })
  async function validateRoom(body: unknown, actor: Express.Request['actor'], old?: Room) {
    const institute = old ? null : await Settings.findById('institute').lean()
    const m = institute?.region
    const { open, close, brokerage, bps } = m ?? {}
    const data = classInput.parse({
      capital: institute?.capital,
      open,
      close,
      brokerage,
      bps,
      region: old?.region ?? (m ? marketProfile(m) : undefined),
      ...z.record(z.string(), z.unknown()).parse(body),
    })
    check(
      !Object.values(data.rules?.actions ?? {}).some((a) => a === 'Fail' || a === 'Deduct'),
      'Invalid classroom response',
      400
    )
    check(
      !old || (old.region?.currency ?? 'INR') === (data.region?.currency ?? 'INR'),
      'Create a new classroom to change currency',
      409
    )
    check(actor.role === 'admin' || actor._id === data.teacher)
    check(
      (await Users.exists({ _id: data.teacher, active: true, role: 'teacher' })) &&
        (await Stocks.countDocuments({ symbol: { $in: data.symbols } })) === data.symbols.length,
      'Select an active teacher and existing stocks',
      400
    )
    return data
  }
  api.post('/rooms', staff, async (req, res) => {
    const r = await Rooms.create({
      ...(await validateRoom(req.body, req.actor)),
      code: randomBytes(4).toString('hex').toUpperCase(),
    })
    await audit(req, 'class.created', r._id)
    res.status(201).json(r)
  })
  api.use('/rooms/:id', classroom, room)
  room.put('/rules', staff, async (req, res) => {
    const data = rules.parse(req.body)
    check(
      !Object.values(data.actions).some((a) => a === 'Fail' || a === 'Deduct'),
      'Marks apply only to examinations',
      400
    )
    await Rooms.updateOne({ _id: req.classroom._id }, { rules: data })
    await audit(req, 'rules.updated', req.classroom._id)
    res.json(true)
  })
  room.put('/', staff, async (req, res) => {
    const r = req.classroom
    check(!busy(r._id), 'End the market before editing', 409)
    await Rooms.updateOne({ _id: r._id }, await validateRoom(req.body, req.actor, r))
    revoke(r.teacher)
    for (const id of await Members.distinct('user', { room: r._id })) revoke(id)
    await audit(req, 'class.edited', r._id)
    res.json(true)
  })
  room.get('/members', staff, async (req, res) => {
    const rows = await Members.find({ room: req.classroom._id }).lean(),
      users = await Users.find({ _id: { $in: rows.map((m) => m.user) } })
        .select(publicFields)
        .lean()
    res.json(users.map((u) => ({ ...u, ...profileMember(rows.find((m) => m.user === u._id)) })))
  })
  room.post('/members', staff, async (req, res) => {
    const room = req.classroom._id
    let input: unknown[] = [req.body]
    if (typeof req.body.csv === 'string') {
      try {
        input = parse(req.body.csv, { columns: true, bom: true, skip_empty_lines: true, trim: true })
      } catch {
        check(false, 'Invalid CSV', 400)
      }
    }
    const rows = z
      .array(z.object({ email, name: name.optional(), password: password.optional() }).strict())
      .min(1)
      .max(100)
      .parse(input)
    check(new Set(rows.map((x) => x.email)).size === rows.length, 'Duplicate emails', 400)
    // Bound Argon2 memory during bulk imports.
    const prepare = async (data: (typeof rows)[number]) => {
      const found = await Users.findOne({ email: data.email })
      if (found) {
        check(found.role === 'student' && found.active, 'Invalid student', 400)
        return { id: found._id }
      }
      check(data.name && data.password, 'New students require name and password', 400)
      return {
        account: {
          name: data.name,
          email: data.email,
          role: 'student' as const,
          hash: await hash(data.password),
        },
      }
    }
    const prepared: Awaited<ReturnType<typeof prepare>>[] = []
    for (const row of rows) prepared.push(await prepare(row))
    await mongoose.connection.transaction(async (session) => {
      for (const p of prepared) {
        const user = p.id ?? (await Users.create([p.account!], { session }))[0]._id
        await Members.updateOne(
          { room, user },
          { $setOnInsert: { room, user } },
          { upsert: true, session }
        )
      }
    })
    await audit(req, 'class.enrolled.' + rows.length, room)
    res.json(true)
  })
  room.patch('/members/:uid', staff, async (req, res) => {
    const user = z.uuid().parse(req.params.uid),
      blocked = z.boolean().parse(req.body.blocked)
    await Members.updateOne({ room: req.classroom._id, user }, { blocked })
    if (blocked) await live.restrict(req.classroom._id, user)
    await audit(req, 'trading.blocked.' + blocked, user)
    res.json(true)
  })
  room.delete('/members/:uid', staff, async (req, res) => {
    const user = z.uuid().parse(req.params.uid)
    check(!busy(req.classroom._id), 'End market before removing students', 409)
    await Members.deleteOne({ room: req.classroom._id, user })
    revoke(user)
    await audit(req, 'class.removed', user)
    res.json(true)
  })
  app.use((_req, res) => {
    res.status(404).json({ error: 'Unknown route' })
  })
  app.use(errors)
  return { app, server, ...live }
}
function profileMember(m?: { blocked: boolean; share: boolean }) {
  return { blocked: m?.blocked, share: m?.share }
}
