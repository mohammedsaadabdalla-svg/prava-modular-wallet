import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as app from '../../app.js'

let baseUrl
let server

beforeAll(() => {
  server = app.createServer()
  server.listen(0)
  const { port } = server.address()
  baseUrl = `http://localhost:${port}`
})

afterAll(() => {
  server.close()
})

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('server routes', () => {
  it('GET / returns HTML', async () => {
    const res = await fetch(baseUrl)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/html/)
  })

  it('OPTIONS / returns CORS headers', async () => {
    const res = await fetch(baseUrl, { method: 'OPTIONS' })
    expect(res.status).toBe(204)
  })

  it('GET /api/cards returns JSON array', async () => {
    const res = await fetch(`${baseUrl}/api/cards`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/json/)
    const body = await res.json()
    expect(Array.isArray(body)).toBe(true)
  })

  it('POST /api/cards/enroll creates a session', async () => {
    const res = await fetch(`${baseUrl}/api/cards/enroll`, { method: 'POST' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.session_id).toBeTruthy()
    expect(body.iframe_url).toBeTruthy()
  })

  it('POST /api/mandate/create creates a mandate session', async () => {
    const res = await fetch(`${baseUrl}/api/mandate/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.session_id).toBeTruthy()
  })

  it('GET /api/mandates returns JSON array', async () => {
    const res = await fetch(`${baseUrl}/api/mandates`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body)).toBe(true)
  })

  it('GET /api/agent/status returns agent info', async () => {
    const res = await fetch(`${baseUrl}/api/agent/status`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toHaveProperty('status')
  })

  it('GET /api/ucp/search requires q param', async () => {
    const res = await fetch(`${baseUrl}/api/ucp/search`)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('Missing query')
  })

  it('GET /api/ucp/search with q returns results', async () => {
    const res = await fetch(`${baseUrl}/api/ucp/search?q=headphones&limit=2`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.results).toBeDefined()
  })

  it('GET /unknown returns 404', async () => {
    const res = await fetch(`${baseUrl}/api/nonexistent`)
    expect(res.status).toBe(404)
  })

  it('all OPTIONS endpoints return CORS headers', async () => {
    const endpoints = ['/api/cards', '/api/cards/enroll', '/api/mandates', '/api/mandate/create',
      '/api/agent/status', '/api/agent/link', '/api/ucp/search']
    for (const ep of endpoints) {
      const res = await fetch(`${baseUrl}${ep}`, { method: 'OPTIONS' })
      expect(res.status).toBe(204)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
    }
  })

  describe('error handling', () => {
    it('GET /api/ucp/product without params returns 400', async () => {
      const res = await fetch(`${baseUrl}/api/ucp/product`)
      expect(res.status).toBe(400)
    })

    it('POST /api/ucp/quote without body returns 400', async () => {
      const res = await fetch(`${baseUrl}/api/ucp/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      expect(res.status).toBe(400)
    })

    it('GET /api/session/nonexistent/result returns error', async () => {
      const res = await fetch(`${baseUrl}/api/session/sess_nonexistent/result`)
      expect(res.status).toBe(500)
    })
  })
})
