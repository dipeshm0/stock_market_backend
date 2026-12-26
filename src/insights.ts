import mongoose from 'mongoose'
import { z } from 'zod'
import type { Router } from 'express'
import type { Server } from 'socket.io'
import { Audit, Users } from './db'
import { check, page, staff } from './security'
import { india } from './contracts/region'
import { ticker } from './contracts/contracts'
import { categories, levels, reviews, type Flag } from './contracts/rules'
import { findings } from './behaviour'
import { Mistakes, Portfolios, type Change } from './books'

export function warnings(io: Server, change: Change) {
  for (const f of change.flags ?? findings(change.book)) {
    const target = () => io.to(f.room + ':' + f.user).to('staff:' + f.room)
    target().emit('trading:mistake-detected', f)
    if (f.severity === 'HIGH') target().emit('trading:risk-warning', { id: f._id, category: f.category })
    if (f.action === 'Reject' || change.error) target().emit('trading:limit-reached', { id: f._id })
    if (change.book.blocked || change.book.monitor?.failed)
      target().emit('trading:suspended', { run: f.run })
  }
}
const query = z.object({
  user: z.uuid().optional(),
  run: z.uuid().optional(),
  exam: z.uuid().optional(),
  symbol: ticker.optional(),
  category: z.enum(categories).optional(),
  severity: z.enum(levels).optional(),
  review: z.enum(reviews).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
})
export function insights(room: Router, io: Server) {
  room.get('/mistakes', async (req, res) => {
    const { from, to, ...params } = query.parse(req.query)
    const user = req.actor.role === 'student' ? req.actor._id : params.user
    const scope = {
      room: req.classroom._id,
      ...(user && { user }),
      ...(params.run && { run: params.run }),
      ...(params.exam && { exam: params.exam }),
    }
    const dates = { ...(from && { $gte: new Date(from) }), ...(to && { $lt: new Date(to) }) }
    const range = from || to ? { createdAt: dates } : {}
    const filter = { ...params, ...scope, ...range }
    const list = await Mistakes.find(filter)
      .sort({ createdAt: -1, _id: 1 })
      .skip(page(req))
      .limit(50)
      .lean()
    const [stats] = await Mistakes.aggregate([
      { $match: filter },
      {
        $facet: Object.fromEntries(
          ['category', 'severity', 'user'].map((k) => [
            k,
            [{ $group: { _id: '$' + k, count: { $sum: 1 } } }, { $sort: { count: -1 } }],
          ])
        ),
      },
    ])
    const totals = await Portfolios.aggregate([
      { $match: { ...scope, ...range, 'book.monitor': { $exists: true } } },
      {
        $group: {
          _id: '$user',
          entries: { $sum: '$book.monitor.entries' },
          stops: { $sum: '$book.monitor.stops' },
          safe: { $sum: '$book.monitor.safe' },
          known: { $sum: '$book.monitor.known' },
          risk: { $sum: '$book.monitor.riskSum' },
          drawdown: { $max: '$book.drawdown' },
          exposure: { $max: '$book.monitor.exposure' },
        },
      },
    ])
    const weekly = await Mistakes.aggregate([
      { $match: filter },
      {
        $group: {
          _id: {
            $dateToString: {
              date: '$createdAt',
              format: '%G-W%V',
              timezone: req.classroom.region?.zone ?? india.zone,
            },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: -1 } },
      { $limit: 12 },
    ])
    const riskStudents = await Mistakes.distinct('user', {
      ...filter,
      category: {
        $in: [
          'Excess risk',
          'Stock exposure',
          'Total exposure',
          'Combined risk',
          'Position count',
          'Margin',
        ],
      },
    })
    const names = await Users.find({ _id: { $in: [...totals, ...stats.user].map((row) => row._id) } })
      .select('name')
      .lean()
    res.json({
      list,
      stats,
      totals,
      weekly,
      riskStudents,
      names: Object.fromEntries(names.map((n) => [n._id, n.name])),
    })
  })
  room.patch('/mistakes/:mid', staff, async (req, res) => {
    const data = z
      .object({ review: z.enum(reviews), feedback: z.string().trim().max(1000) })
      .strict()
      .parse(req.body)
    const key = { room: req.classroom._id, _id: z.uuid().parse(req.params.mid) }
    const flag = await mongoose.connection.transaction(async (session) => {
      const f = await Mistakes.findOneAndUpdate(key, data, { returnDocument: 'after', session })
      check(f, 'Finding not found', 404)
      await Audit.create(
        [
          {
            actor: req.actor._id,
            subject: f._id,
            action: 'mistake.' + data.review + ' ' + data.feedback,
          },
        ],
        { session }
      )
      return f
    })
    io.to(key.room + ':' + flag.user).emit('trading:feedback-added', { id: key._id })
    res.json(true)
  })
}
