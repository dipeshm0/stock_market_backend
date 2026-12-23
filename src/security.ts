import { createHash, randomBytes } from 'node:crypto'
import * as argon2 from '@node-rs/argon2'
import type { Request, Response, NextFunction } from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { z } from 'zod'
import { Users, Rooms, Members, Sessions, Audit } from './db'
import { allowedOrigin, env } from './config'
import { User, Room } from './contracts/contracts'
declare global {
  namespace Express {
    interface Request {
      actor: User
      classroom: Room
      csrf: string
    }
  }
}
export class Failure extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}
export function check(value: unknown, message = 'Access denied', status = 403): asserts value {
  if (!value) throw new Failure(status, message)
}
export const secret = () => randomBytes(32).toString('base64url')
export const digest = (str: string) => createHash('sha256').update(str).digest('hex')
export const hash = (pw: string) =>
  argon2.hash(pw, {
    algorithm: argon2.Algorithm.Argon2id,
    memoryCost: 32768,
    timeCost: 3,
    parallelism: 1,
  })
export const publicFields = '_id role email name active'
export const profile = ({ _id, name, email, role, active }: User) => ({ _id, name, email, role, active })
export async function auth(token?: string) {
  if (!token) return
  const session = await Sessions.findOne({
    _id: digest(token),
    kind: 'login',
    expires: { $gt: new Date() },
  }).lean()
  if (session)
    return Users.findOne({ _id: session.user, version: session.version, active: true, deletedAt: null })
      .select(publicFields)
      .lean()
}
export function origin(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin
  res.vary('Origin')
  res.set('Cache-Control', 'no-store')
  if (origin !== undefined || !['GET', 'HEAD'].includes(req.method)) {
    check(allowedOrigin(origin), 'Invalid request origin')
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
    })
  }
  if (req.method === 'OPTIONS') {
    res.set({
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token',
    })
    res.sendStatus(204)
    return
  }
  next()
}
export async function authenticated(req: Request, _: Response, next: NextFunction) {
  const token = req.cookies.sid
  const user = await auth(token)
  check(user, 'Please sign in', 401)
  req.actor = user
  req.csrf = digest('csrf:' + token)
  if (req.method !== 'GET') check(req.get('x-csrf-token') === req.csrf, 'Invalid CSRF token')
  next()
}
export function staff(req: Request, _: Response, next: NextFunction) {
  check(req.actor.role !== 'student')
  next()
}
export function admin(req: Request, _: Response, next: NextFunction) {
  check(req.actor.role === 'admin')
  next()
}
export async function access(user: User, id: string) {
  const room = await Rooms.findById(z.uuid().parse(id)).lean()
  check(
    room &&
      (user.role === 'admin' ||
        (user.role === 'teacher' && room.teacher === user._id) ||
        (user.role === 'student' &&
          !room.archived &&
          (await Members.exists({ room: id, user: user._id }))))
  )
  return room
}
export async function classroom(req: Request, _: Response, next: NextFunction) {
  req.classroom = await access(req.actor, String(req.params.id))
  next()
}
export function page(req: Request) {
  return z.coerce.number().int().min(0).max(100000).default(0).parse(req.query.page) * 50
}
export const audit = (req: Request, action: string, subject = '') =>
  Audit.create({ actor: req.actor._id, action, subject })
export const limiter = (limit: number, windowMs = 60000, identity = false) =>
  rateLimit({
    limit,
    windowMs,
    ...(identity
      ? {
          keyGenerator: (req: Request) =>
            ipKeyGenerator(req.ip ?? '127.0.0.1') +
            ':' +
            digest(typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'reset'),
        }
      : {}),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Try again later.' },
    skip: () => env.NODE_ENV === 'test',
  })
export function errors(error: unknown, _: Request, res: Response, _next: NextFunction) {
  if (error instanceof Failure) return res.status(error.status).json({ error: error.message })
  if (error instanceof z.ZodError) {
    const issue = error.issues[0]
    return res
      .status(400)
      .json({ error: [issue.path.join('.'), issue.message].filter(Boolean).join(' · ') })
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === 11000)
    return res
      .status(409)
      .json({
        error:
          'keyPattern' in error &&
          error.keyPattern &&
          typeof error.keyPattern === 'object' &&
          'email' in error.keyPattern
            ? 'That email is already in use'
            : 'Already exists',
      })
  if (
    error instanceof SyntaxError ||
    (error && typeof error === 'object' && 'status' in error && error.status === 413)
  )
    return res.status(400).json({ error: 'Invalid request body' })
  console.error('Request failed', error instanceof Error ? error.name : 'unknown')
  res.status(500).json({ error: 'Request failed' })
}
