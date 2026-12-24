const { resolve } = require('node:path')

afterEach(() => jest.restoreAllMocks())

test('the backend reads its own .env and leaves hosting variables in control', () => {
  jest.replaceProperty(process, 'env', {
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://app.example.org/',
    MONGODB_URI: 'mongodb://127.0.0.1/unused',
  })
  jest.isolateModules(() => {
    const dotenv = require('dotenv')
    // Verify the resolved path without reading a developer's private file.
    const load = jest.spyOn(dotenv, 'config').mockReturnValue({ parsed: {} })
    const { allowedOrigin } = require('../dist/config')
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ path: resolve(__dirname, '../.env'), override: false })
    )
    expect(allowedOrigin('https://app.example.org')).toBe(true)
    expect(allowedOrigin('https://app.example.org.invalid')).toBe(false)
  })
})

test('test mode skips .env and supports the legacy APP_ORIGIN setting', () => {
  jest.replaceProperty(process, 'env', { NODE_ENV: 'test', APP_ORIGIN: 'http://localhost:5173' })
  jest.isolateModules(() => {
    const load = jest.spyOn(require('dotenv'), 'config').mockReturnValue({ parsed: {} })
    const { origins } = require('../dist/config')
    expect(load).not.toHaveBeenCalled()
    expect(origins).toEqual(['http://localhost:5173'])
  })
})

test.each(['https://*.example.org', 'https://example.org/api', 'http://example.org'])(
  'rejects unsafe or non-origin production value %s',
  (value) => {
    jest.replaceProperty(process, 'env', {
      NODE_ENV: 'production',
      FRONTEND_URL: value,
      MONGODB_URI: 'mongodb://127.0.0.1/unused',
    })
    jest.isolateModules(() => {
      jest.spyOn(require('dotenv'), 'config').mockReturnValue({ parsed: {} })
      expect(() => require('../dist/config')).toThrow(/FRONTEND_URL/)
    })
  }
)
