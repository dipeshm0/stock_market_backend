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

test.each([
  ['development', 'true', true],
  [undefined, 'true', true],
  ['development', 'false', false],
  ['test', 'true', false],
])('session transport with NODE_ENV=%s and RENDER=%s', (mode, render, secure) => {
  const site = 'https://class.example.net'
  const local = 'http://localhost:5173'
  jest.replaceProperty(process, 'env', {
    NODE_ENV: mode,
    RENDER: render,
    FRONTEND_URL: site + ',' + local,
    SESSION_CROSS_SITE_ORIGINS: site,
  })
  jest.isolateModules(() => {
    jest.spyOn(require('dotenv'), 'config').mockReturnValue({ parsed: {} })
    const { production, secureSessionCookies, usePartitionedSession } = require('../dist/config')
    expect(production).toBe(false)
    expect(secureSessionCookies).toBe(secure)
    expect(usePartitionedSession(site)).toBe(secure)
    expect(usePartitionedSession(local, 'cross-site')).toBe(false)
    expect(usePartitionedSession(site + '.invalid', 'cross-site')).toBe(false)
  })
})

test('only selected production origins can use partitioned sessions without Fetch Metadata', () => {
  const site = 'https://class.example.net'
  const sameSite = 'https://app.example.org'
  jest.replaceProperty(process, 'env', {
    NODE_ENV: 'production',
    FRONTEND_URL: sameSite + ', ' + site,
    SESSION_CROSS_SITE_ORIGINS: site + '/',
    MONGODB_URI: 'mongodb://127.0.0.1/unused',
  })
  jest.isolateModules(() => {
    jest.spyOn(require('dotenv'), 'config').mockReturnValue({ parsed: {} })
    const { usePartitionedSession } = require('../dist/config')
    expect(usePartitionedSession(site)).toBe(true)
    expect(usePartitionedSession(sameSite)).toBe(false)
    expect(usePartitionedSession(sameSite, 'same-site')).toBe(false)
    expect(usePartitionedSession(site + '.invalid', 'cross-site')).toBe(false)
    expect(usePartitionedSession(undefined, 'cross-site')).toBe(false)
  })
})

test('the session cookie setting cannot add another allowed origin', () => {
  jest.replaceProperty(process, 'env', {
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://app.example.org',
    SESSION_CROSS_SITE_ORIGINS: 'https://app.example.org, https://app.example.org.invalid',
    MONGODB_URI: 'mongodb://127.0.0.1/unused',
  })
  jest.isolateModules(() => {
    jest.spyOn(require('dotenv'), 'config').mockReturnValue({ parsed: {} })
    expect(() => require('../dist/config')).toThrow(/SESSION_CROSS_SITE_ORIGINS/)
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
