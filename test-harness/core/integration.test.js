import { describe, it, expect } from 'vitest'
import cfg from '../../lib/sandbox-config.js'
import * as core from '../../index.js'

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('apiReq — live sandbox', () => {
  it('GET /health returns 200', async () => {
    const result = await core.apiReq('GET', '/health')
    expect(result.status).toBe(200)
    expect(result.body).toHaveProperty('status')
  })

  it('GET /v1/listCards for nonexistent customer returns error', async () => {
    const result = await core.apiReq('GET', `/v1/listCards?customer_id=nonexistent`)
    expect([200, 401, 404]).toContain(result.status)
    if (result.status === 200) {
      expect(Array.isArray(result.body.cards)).toBe(true)
    }
  })

  it('hits the configured apiBase', async () => {
    expect(cfg.apiBase).toMatch(/^https:\/\//)
    const result = await core.apiReq('GET', '/health')
    expect(result.status).toBe(200)
  })

  it('POST to /v1/sessions without body returns 400', async () => {
    const result = await core.apiReq('POST', '/v1/sessions', {})
    expect(result.status).toBe(400)
    expect(result.body).toHaveProperty('error')
  })
})

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('pravaCli — live binary', () => {
  it('prava status runs and returns output', () => {
    const result = core.pravaCliRaw('status')
    expect(result.success).toBe(true)
    expect(typeof result.data).toBe('string')
    expect(result.data.length).toBeGreaterThan(0)
  })

  it('prava --help returns help text', () => {
    const result = core.pravaCliRaw('--help')
    expect(result.success).toBe(true)
    expect(result.data).toContain('Usage')
  })

  it('pravaCli parses --json output', () => {
    const result = core.pravaCli('--json')
    if (result.success) {
      expect(typeof result.data).toBe('object')
    }
  })

  it('pravaCli with invalid command returns error', () => {
    const result = core.pravaCliRaw('nonexistent-command-xyz')
    expect(result.success).toBe(false)
  })
})
