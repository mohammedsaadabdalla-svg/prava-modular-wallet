import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import nock from 'nock'
import cfg from '../../lib/sandbox-config.js'

vi.mock('node:child_process', () => {
  const execSync = vi.fn()
  return { execSync, default: { execSync } }
})

import { execSync } from 'node:child_process'
import * as core from '../../index.js'

const API = cfg.apiBase

describe('apiReq', () => {
  afterEach(() => nock.cleanAll())

  it('makes GET request and returns parsed JSON', async () => {
    const scope = nock(API, {
      reqheaders: { authorization: `Bearer ${cfg.secretKey}` },
    })
      .get('/v1/test')
      .reply(200, { data: 'ok' })

    const result = await core.apiReq('GET', '/v1/test')
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ data: 'ok' })
    scope.done()
  })

  it('makes POST request with body', async () => {
    const scope = nock(API)
      .post('/v1/test', { foo: 'bar' })
      .reply(201, { id: 'abc' })

    const result = await core.apiReq('POST', '/v1/test', { foo: 'bar' })
    expect(result.status).toBe(201)
    expect(result.body).toEqual({ id: 'abc' })
    scope.done()
  })

  it('handles non-JSON response', async () => {
    const scope = nock(API)
      .get('/v1/test')
      .reply(200, 'plain text', { 'Content-Type': 'text/plain' })

    const result = await core.apiReq('GET', '/v1/test')
    expect(result.status).toBe(200)
    expect(result.body).toBe('plain text')
    scope.done()
  })

  it('handles network error', async () => {
    nock(API)
      .get('/v1/test')
      .replyWithError('ECONNREFUSED')

    const result = await core.apiReq('GET', '/v1/test')
    expect(result.status).toBe(0)
    expect(result.error).toBeDefined()
  })

  it('passes through non-200 status codes', async () => {
    const scope = nock(API)
      .get('/v1/test')
      .reply(401, { error: { message: 'Unauthorized' } })

    const result = await core.apiReq('GET', '/v1/test')
    expect(result.status).toBe(401)
    expect(result.body.error.message).toBe('Unauthorized')
    scope.done()
  })
})

describe('pravaCli', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns parsed JSON on success', () => {
    vi.mocked(execSync).mockReturnValue(JSON.stringify({ result: 'ok' }))

    const result = core.pravaCli('test command')
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ result: 'ok' })
    expect(vi.mocked(execSync)).toHaveBeenCalledWith(
      expect.stringContaining('test command --json 2>/dev/null'),
      expect.any(Object),
    )
  })

  it('returns error on CLI failure', () => {
    vi.mocked(execSync).mockImplementation(() => {
      const err = new Error('Command failed')
      err.stderr = ''
      throw err
    })

    const result = core.pravaCli('bad command')
    expect(result.success).toBe(false)
    expect(result.error).toBe('Command failed')
  })

  it('returns error on invalid JSON output', () => {
    vi.mocked(execSync).mockReturnValue('not json')

    const result = core.pravaCli('test')
    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid JSON')
  })
})

describe('pravaCliRaw', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns raw string output', () => {
    vi.mocked(execSync).mockReturnValue('raw output')

    const result = core.pravaCliRaw('test')
    expect(result.success).toBe(true)
    expect(result.data).toBe('raw output')
  })

  it('returns error on failure', () => {
    vi.mocked(execSync).mockImplementation(() => {
      const err = new Error('fail')
      err.stderr = ''
      throw err
    })

    const result = core.pravaCliRaw('test')
    expect(result.success).toBe(false)
  })
})

describe('ok', () => {
  it('writes 200 with JSON data', () => {
    let status, headers, body
    const res = {
      writeHead: (s, h) => { status = s; headers = h },
      end: (b) => { body = b },
    }

    core.ok(res, { message: 'success' })

    expect(status).toBe(200)
    expect(headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(body)).toEqual({ message: 'success' })
  })
})

describe('fail', () => {
  it('writes given status with error JSON', () => {
    let status, headers, body
    const res = {
      writeHead: (s, h) => { status = s; headers = h },
      end: (b) => { body = b },
    }

    core.fail(res, 400, 'Bad request')

    expect(status).toBe(400)
    expect(headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(body)).toEqual({ error: 'Bad request' })
  })
})
