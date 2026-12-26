import { z } from 'zod'
import { Schema } from 'mongoose'
import type { Router } from 'express'
import type { Server } from 'socket.io'
import { User, ticker } from './contracts/contracts'
import { table, Members, Users, Settings } from './db'
import { check, staff, page, audit } from './security'
import { Drawings } from './preferences'
import { account } from './contracts/book'
import { metrics } from './contracts/metrics'
import { Portfolios } from './books'
import { quotes, type State } from './market'
const fields = {
  user: { type: String, index: true },
  room: { type: String, index: true },
  text: String,
  run: String,
}
type Note = { user: string; room: string; text: string; run: string }
const Journals = table<Note>('TradingJournal', fields)
const Messages = table<Note>('Notification', fields)
const Reports = table<{ run: string; user: string; summary: unknown }>(
  'Report',
  { run: String, user: String, summary: Schema.Types.Mixed },
  [['run', 'user']]
)
export function reports(
  room: Router,
  io: Server,
  presence: Map<string, number>,
  lookup: (id: string) => State | undefined,
  previous: (id: string) => Promise<State | undefined>
) {
  room.get('/messages', async (req, res) => {
    const id = req.classroom._id
    res.json(
      await Messages.find({ room: id, user: { $in: ['*', req.actor._id] } })
        .sort({ createdAt: -1 })
        .skip(page(req))
        .limit(50)
    )
  })
  room.post('/messages', staff, async (req, res) => {
    const { user, text } = z
      .object({ user: z.uuid().or(z.literal('*')), text: z.string().trim().min(1).max(500) })
      .parse(req.body)
    const room = req.classroom._id
    check(user === '*' || (await Members.exists({ room, user })))
    const doc = await Messages.create({ user, text, room, run: lookup(room)?.id })
    io.to(user === '*' ? room : room + ':' + user).emit('teacher:announcement', doc.toObject())
    await audit(req, 'message.sent', user)
    res.json(true)
  })
  room.post('/journal', async (req, res) => {
    check(req.actor.role === 'student')
    const state = lookup(req.classroom._id)
    check(state, 'Start a session first', 409)
    await Journals.create({
      run: state.id,
      room: req.classroom._id,
      user: req.actor._id,
      text: z.string().trim().min(1).max(2000).parse(req.body.text),
    })
    res.json(true)
  })
  room.get('/journal', async (req, res) => {
    res.json(
      await Journals.find({ room: req.classroom._id, user: req.actor._id })
        .sort({ createdAt: -1 })
        .skip(page(req))
        .limit(50)
    )
  })
  room.post('/broadcast', staff, async (req, res) => {
    const symbol = ticker.parse(req.body.symbol),
      room = req.classroom._id
    check(req.classroom.symbols.includes(symbol))
    const drawings = (await Drawings.findOne({ room, symbol, user: req.actor._id }).lean())?.data ?? []
    io.to(room).emit('teacher:drawings', { symbol, drawings })
    await audit(req, 'chart.shared', room)
    res.json(true)
  })
  room.get('/annotations', staff, async (req, res) => {
    const user = z.uuid().parse(req.query.user),
      symbol = ticker.parse(req.query.symbol),
      room = req.classroom._id
    check(await Members.exists({ room, user, share: true }))
    res.json((await Drawings.findOne({ room, user, symbol }))?.data ?? [])
  })
  room.get('/reports', async (req, res) => {
    const id = req.classroom._id,
      live = lookup(id),
      run = z.uuid().optional().parse(req.query.run) ?? live?.id
    const state = run && run !== live?.id ? await previous(run) : live
    check(!run || state?.room._id === id)
    const mine = req.actor.role === 'student' ? { user: req.actor._id } : {}
    const members = await Members.find({ room: id, ...mine }).lean()
    const books = run ? await Portfolios.find({ run, ...mine }).lean() : []
    const profiles = await Users.find({ _id: { $in: [...members, ...books].map((m) => m.user) } })
      .select('name')
      .lean()
    const notes = run
      ? await Journals.find({ room: id, run, ...mine })
          .sort({ createdAt: -1 })
          .lean()
      : []
    const weight = (await Settings.findById('institute').select('drawdownWeight'))?.drawdownWeight ?? 1
    const rows = profiles
      .map((u) => {
        const m = members.find((m) => m.user === u._id)
        const book =
          books.find((b) => b.user === u._id)?.book ??
          account(run ?? '', u._id, state?.room.capital ?? req.classroom.capital)
        const summary = metrics(book, state?.room ?? req.classroom, state ? quotes(state) : [], weight)
        return {
          region: (state?.room ?? req.classroom).region,
          user: u._id,
          name: u.name,
          book,
          notes: notes.filter((n) => n.user === u._id),
          summary,
          share: !!m?.share,
          blocked: m?.blocked || book.blocked,
          online: presence.has(id + ':' + u._id),
        }
      })
      .sort((a, b) => b.summary.score - a.summary.score)
    if (run && state?.status === 'ended' && rows.length)
      await Reports.bulkWrite(
        rows.map(({ user, summary }) => ({
          updateOne: { filter: { run, user }, update: { $set: { summary } }, upsert: true },
        }))
      )
    res.json(rows)
  })
}
