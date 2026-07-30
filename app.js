import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ok, fail } from './index.js'
import { listCards, deleteCard, enrollCard } from './card-enrollment.js'
import { createMandateSetup, getSessionResult, chargeMandate, reportCharge, listMandates, getMandate, cancelMandate, pauseMandate, resumeMandate } from './mandate.js'
import { getStatus, linkAgent, pollLink, unlink } from './agent.js'
import { searchProducts, getProduct, quoteVariant, listAddresses } from './ucp.js'
import * as shopifyUcp from './shopify-ucp.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HTML_PATH = path.resolve(__dirname, 'index.html')
const TEST_HARNESS_DIR = path.resolve(__dirname, 'test-harness')

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => data += c)
    req.on('end', () => {
      try { resolve(JSON.parse(data)) }
      catch { resolve({}) }
    })
  })
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  const pathname = url.pathname
  const method = req.method

  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (method === 'OPTIONS') { res.writeHead(204); res.end(); return }

  // Serve HTML
  if (pathname === '/' && method === 'GET') {
    try {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(fs.readFileSync(HTML_PATH, 'utf-8'))
    } catch { fail(res, 500, 'HTML not found') }
    return
  }
  if (pathname === '/card-enroll' && method === 'GET') {
    try {
      const enrollPath = path.resolve(__dirname, 'card-enroll.html')
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(fs.readFileSync(enrollPath, 'utf-8'))
    } catch { fail(res, 500, 'Page not found') }
    return
  }

  // Serve test-harness static files
  if (pathname.startsWith('/test-harness/') && method === 'GET') {
    const rel = pathname.replace('/test-harness/', '')
    const filePath = path.resolve(TEST_HARNESS_DIR, rel)
    if (!filePath.startsWith(TEST_HARNESS_DIR)) return fail(res, 403, 'Forbidden')
    try {
      const ext = path.extname(filePath)
      const contentType = MIME[ext] || 'application/octet-stream'
      res.writeHead(200, { 'Content-Type': contentType })
      res.end(fs.readFileSync(filePath))
    } catch {
      fail(res, 404, 'Not found')
    }
    return
  }

  // ── Cards ──
  if (pathname === '/api/cards' && method === 'GET') {
    const r = await listCards()
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/cards/enroll' && method === 'POST') {
    const r = await enrollCard()
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/cards/delete' && method === 'POST') {
    const b = await readBody(req)
    const r = await deleteCard(b.card_id)
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Mandates ──
  if (pathname === '/api/mandates' && method === 'GET') {
    const r = await listMandates()
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/mandate/create' && method === 'POST') {
    const b = await readBody(req)
    const r = await createMandateSetup(b.card_id || null)
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const sessionMatch = pathname.match(/^\/api\/session\/([^/]+)\/result$/)
  if (sessionMatch && method === 'GET') {
    const r = await getSessionResult(sessionMatch[1])
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const mandateMatch = pathname.match(/^\/api\/mandate\/([^/]+)$/)
  if (mandateMatch && method === 'GET') {
    const r = await getMandate(mandateMatch[1])
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const chargeMatch = pathname.match(/^\/api\/mandate\/([^/]+)\/charge$/)
  if (chargeMatch && method === 'POST') {
    const b = await readBody(req)
    const r = await chargeMandate(chargeMatch[1], b.amount)
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const reportMatch = pathname.match(/^\/api\/mandate\/([^/]+)\/charges\/([^/]+)\/report$/)
  if (reportMatch && method === 'POST') {
    const b = await readBody(req)
    const r = await reportCharge(reportMatch[1], reportMatch[2], b.status, b.amount)
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Agent ──
  if (pathname === '/api/agent/status' && method === 'GET') {
    const r = getStatus()
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/agent/link' && method === 'POST') {
    const b = await readBody(req)
    const r = linkAgent(b.name || 'Agent', b.platform || 'custom')
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/agent/poll' && method === 'POST') {
    const r = pollLink()
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/agent/unlink' && method === 'POST') {
    const r = unlink()
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── UCP (via Prava) ──
  if (pathname === '/api/ucp/search' && method === 'GET') {
    const q = url.searchParams.get('q')
    const limit = url.searchParams.get('limit') || 10
    const intent = url.searchParams.get('intent') || undefined
    if (!q) return fail(res, 400, 'Missing query parameter q')
    const r = searchProducts(q, { limit: Number(limit), intent })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/ucp/product' && method === 'GET') {
    const pid = url.searchParams.get('pid')
    const merchant = url.searchParams.get('merchant')
    if (!pid || !merchant) return fail(res, 400, 'Missing pid or merchant')
    const r = getProduct(pid, merchant)
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/ucp/quote' && method === 'POST') {
    const b = await readBody(req)
    if (!b.variant_id || !b.merchant) return fail(res, 400, 'Missing variant_id or merchant')
    const r = quoteVariant(b.variant_id, b.merchant, { quantity: b.quantity || 1 })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── UCP Direct (Shopify Catalog) ──
  if (pathname === '/api/ucp-direct/search' && method === 'GET') {
    const q = url.searchParams.get('q')
    const limit = Number(url.searchParams.get('limit') || 10)
    const shipsTo = url.searchParams.get('shipsTo') || 'US'
    const priceMin = url.searchParams.get('priceMin') ? Number(url.searchParams.get('priceMin')) : undefined
    const priceMax = url.searchParams.get('priceMax') ? Number(url.searchParams.get('priceMax')) : undefined
    if (!q) return fail(res, 400, 'Missing query parameter q')
    const r = await shopifyUcp.searchProducts(q, { limit, shipsTo, priceMin, priceMax })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/ucp-direct/product' && method === 'GET') {
    const pid = url.searchParams.get('pid')
    const shipsTo = url.searchParams.get('shipsTo') || 'US'
    if (!pid) return fail(res, 400, 'Missing pid')
    const r = await shopifyUcp.getProduct(pid, { shipsTo })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  fail(res, 404, 'Not found')
}

export function createServer() {
  return http.createServer(handle)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const PORT = Number(process.env.PORT || 3100)
  const server = createServer()
  server.listen(PORT, () => {
    console.log(`Modular Wallet running at http://localhost:${PORT}`)
  })
}
