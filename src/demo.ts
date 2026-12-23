import { randomBytes } from 'node:crypto'
import { env, Users, Members, Rooms, demoStocks, seed } from './db'
import { hash } from './security'
import { classInput } from './contracts/contracts'
export async function localDemo() {
  if (env.NODE_ENV === 'production' || (env.NODE_ENV === 'development' && env.MONGODB_URI))
    throw Error('Local only')
  await seed()
  if (await Users.exists({ role: 'admin' })) return
  const ids: string[] = []
  for (const role of ['admin', 'teacher', 'student'] as const) {
    const password = randomBytes(12).toString('base64url')
    const email = role + '@tickroom.test'
    const u = await Users.create({
      name: role === 'admin' ? 'Aditi Mehta' : role === 'teacher' ? 'Riya Shah' : 'Aarav Kapoor',
      email,
      role,
      hash: await hash(password),
    })
    ids.push(u._id)
    console.log('One-time setup • save privately', email, password)
  }
  const room = await Rooms.create({
    ...classInput.parse({
      name: 'Price Action Lab',
      capital: 100000000,
      teacher: ids[1],
      symbols: demoStocks.map((s) => s.symbol),
    }),
    code: 'LAB001',
  })
  await Members.create({ room: room._id, user: ids[2] })
  return room._id
}
