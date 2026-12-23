const { Users, Members, Rooms, demoStocks } = require('../dist/db')
const { hash } = require('../dist/security')
const { classInput } = require('../dist/contracts/contracts')

async function classroom(password) {
  const digest = await hash(password)
  for (const role of ['admin', 'teacher', 'student'])
    await Users.create({ name: 'Test ' + role, email: role + '@tickroom.test', hash: digest, role })
  const teacher = await Users.findOne({ role: 'teacher' }),
    student = await Users.findOne({ role: 'student' })
  const room = await Rooms.create({
    ...classInput.parse({
      teacher: teacher._id,
      name: 'Price Action Lab',
      capital: 100000000,
      symbols: demoStocks.map((s) => s.symbol),
    }),
    code: 'TEST',
  })
  await Members.create({ room: room._id, user: student._id })
  return room
}
module.exports = { classroom }
