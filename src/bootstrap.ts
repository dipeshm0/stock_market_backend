import { connect, disconnect, seed, Users } from './db'
import { email, password } from './contracts/contracts'
import { hash, check } from './security'
async function main() {
  const address = email.parse(process.env.ADMIN_EMAIL),
    pw = password.parse(process.env.ADMIN_PASSWORD)
  await connect()
  await seed()
  check(!(await Users.exists({ role: 'admin' })))
  await Users.create({
    _id: '8c93abdd-aee5-4000-80a1-2f6c67035601',
    role: 'admin',
    name: 'Administrator',
    email: address,
    hash: await hash(pw),
  })
  console.log('First administrator created')
}
main()
  .catch(() => {
    console.error(
      'Bootstrap refused. Verify the database, absence of an administrator and ADMIN_EMAIL / ADMIN_PASSWORD (12–128 characters).'
    )
    process.exitCode = 1
  })
  .finally(disconnect)
