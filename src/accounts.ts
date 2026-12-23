import { Router } from 'express'
import mongoose, { type ClientSession } from 'mongoose'
import { z } from 'zod'
import { userInput } from './contracts/contracts'
import { Audit, Members, Rooms, Sessions, Users } from './db'
import { admin, audit, check, digest, hash, profile, publicFields, secret } from './security'

const update = userInput
  .pick({ name: true, email: true, password: true })
  .extend({
    active: z.boolean(),
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Choose a field to update')

async function managedUser(id: string, session?: ClientSession) {
  const user = await Users.findOne({ _id: id, deletedAt: null }).session(session ?? null)
  check(user, 'Account not found', 404)
  check(user.role === 'teacher' || user.role === 'student', 'Administrator accounts are protected')
  return user
}

export function accounts({
  revoke,
  busy,
}: {
  revoke: (id: string) => void
  busy: (id: string) => boolean
}) {
  const router = Router()
  router.use(admin)
  router.get('/', async (_, res) => {
    res.json(await Users.find({ deletedAt: null }).select(publicFields).sort({ name: 1 }))
  })
  router.post('/', async (req, res) => {
    const data = userInput.strict().parse(req.body)
    check(data.role !== 'admin')
    const user = await Users.create({
      email: data.email,
      name: data.name,
      role: data.role,
      hash: await hash(data.password),
    })
    await audit(req, 'account.created', user._id)
    res.status(201).json(profile(user))
  })
  router.patch('/:uid', async (req, res) => {
    const id = z.uuid().parse(req.params.uid)
    const { password, ...changes } = update.parse(req.body)
    const credentials = password ? { hash: await hash(password) } : {}
    await mongoose.connection.transaction(async (session) => {
      const user = await managedUser(id, session)
      const statusChanged = changes.active !== undefined && changes.active !== user.active
      await Users.updateOne(
        { _id: id },
        { $set: { ...changes, ...credentials }, $inc: { version: 1 } },
        { session }
      )
      await Sessions.deleteMany({ user: id }, { session })
      await Audit.create(
        [
          {
            actor: req.actor._id,
            subject: id,
            action: statusChanged ? 'account.active.' + changes.active : 'account.updated',
          },
        ],
        { session }
      )
    })
    revoke(id)
    res.json(true)
  })
  router.delete('/:uid', async (req, res) => {
    const id = z.uuid().parse(req.params.uid)
    const { replacement } = z
      .object({ replacement: z.uuid().optional() })
      .strict()
      .parse(req.body ?? {})
    await mongoose.connection.transaction(async (session) => {
      const user = await managedUser(id, session)
      if (user.role === 'teacher') {
        const assigned = await Rooms.find({ teacher: id }).select('_id').session(session)
        if (assigned.length) {
          check(
            replacement && replacement !== id,
            'Choose another active teacher to take over the classrooms',
            409
          )
          check(
            !assigned.some((r) => busy(r._id)),
            'End the teacher’s active markets before deleting this account',
            409
          )
          const next = await Users.exists({
            _id: replacement,
            role: 'teacher',
            active: true,
            deletedAt: null,
          }).session(session)
          check(next, 'Choose another active teacher', 409)
          await Rooms.updateMany({ teacher: id }, { $set: { teacher: replacement } }, { session })
          await Audit.create(
            [
              {
                actor: req.actor._id,
                action: 'classrooms.transferred',
                subject: id + ' → ' + replacement,
              },
            ],
            { session }
          )
        }
      } else {
        const rooms = await Members.distinct('room', { user: id }).session(session)
        check(!rooms.some(busy), 'End the student’s active markets before deleting this account', 409)
        await Members.deleteMany({ user: id }, { session })
      }
      // Keep the name and original ID for historical reports, but remove login credentials.
      // The unique email index needs a distinct value outside the accepted email format.
      await Users.updateOne(
        { _id: id },
        {
          $set: { deletedAt: new Date(), active: false, email: 'deleted:' + id },
          $unset: { hash: 1 },
          $inc: { version: 1 },
        },
        { session }
      )
      await Sessions.deleteMany({ user: id }, { session })
      await Audit.create([{ actor: req.actor._id, action: 'account.deleted', subject: id }], { session })
    })
    revoke(id)
    res.json(true)
  })
  router.post('/:uid/reset', async (req, res) => {
    const u = await managedUser(z.uuid().parse(req.params.uid))
    const token = secret()
    await Sessions.deleteMany({ user: u._id, kind: 'reset' })
    await Sessions.create({
      _id: digest(token),
      user: u._id,
      kind: 'reset',
      version: u.version,
      expires: new Date(Date.now() + 900000),
    })
    await audit(req, 'reset.issued', u._id)
    res.json({ token })
  })
  return router
}
