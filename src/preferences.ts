import { Schema } from 'mongoose'
import { z } from 'zod'
import type { Router } from 'express'
import { ticker } from './contracts/contracts'
import { drawing, study } from './contracts/analysis'
import { Members, table } from './db'
import { check } from './security'
function personal(name: string) {
  return table<{ room: string; user: string; symbol: string; data: unknown }>(
    name,
    { room: String, user: String, symbol: String, data: Schema.Types.Mixed },
    [['room', 'user', 'symbol']]
  )
}
const watch = personal('Watchlist'),
  prefs = personal('IndicatorPreferences')
export const Drawings = personal('ChartDrawing')
export function preferences(router: Router) {
  for (const [path, model, validator] of [
    ['watchlist', watch, z.array(ticker).max(50)],
    ['studies', prefs, z.array(study).max(16)],
    ['drawings', Drawings, z.array(drawing).max(100)],
  ] as const) {
    router.get('/' + path, async (req, res) => {
      const symbol = path === 'drawings' ? ticker.parse(req.query.symbol) : '*'
      const key = { room: req.classroom._id, user: req.actor._id, symbol }
      const row = await model.findOne(key).lean()
      res.json(row?.data ?? (path === 'studies' ? null : []))
    })
    router.put('/' + path, async (req, res) => {
      const symbol = path === 'drawings' ? ticker.parse(req.query.symbol) : '*'
      check(symbol === '*' || req.classroom.symbols.includes(symbol))
      const data = validator.parse(req.body)
      await model.updateOne(
        { room: req.classroom._id, user: req.actor._id, symbol },
        { data },
        { upsert: true }
      )
      res.json(true)
    })
  }
  router.get('/sharing', async (req, res) => {
    res.json(!!(await Members.findOne({ room: req.classroom._id, user: req.actor._id }))?.share)
  })
  router.put('/sharing', async (req, res) => {
    await Members.updateOne(
      { room: req.classroom._id, user: req.actor._id },
      { share: z.boolean().parse(req.body.share) }
    )
    res.json(true)
  })
}
