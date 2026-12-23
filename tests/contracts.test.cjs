const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

// Each application checks the same reviewed contract revision independently.
test.each(Object.entries(require('./contracts.json')))('%s matches the protocol revision', (file, pin) => {
  const source = readFileSync(join(__dirname, '../src/contracts', file), 'utf8').replace(/\r\n/g, '\n')
  expect(createHash('sha256').update(source).digest('hex')).toBe(pin)
})
