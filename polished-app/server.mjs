import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { handle as dashboardHandle, HTML_PATH as DASHBOARD_HTML } from './dashboard-page/server.mjs'
import { handle as marketHandle } from './market-page/server.js'

// Single polished-app server: dashboard at /, market page at /market.
// Dashboard API routes (cards/cart/monitors/transactions/mandates/subscriptions)
// and market API routes (/api/chat, /api/models) share this port.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MARKET_HTML = path.resolve(__dirname, 'market-page', 'index.html')

const PORT = Number(process.env.POLISHED_PORT || 3500)

function serveMarketPage(req, res) {
  const urlStr = req.url || '/'
  const qIdx = urlStr.indexOf('?')
  const pathname = qIdx >= 0 ? urlStr.slice(0, qIdx) : urlStr

  // Market page routes under /market
  if (pathname === '/market' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(fs.readFileSync(MARKET_HTML, 'utf-8'))
    return true
  }
  if ((pathname === '/api/chat' && req.method === 'POST') ||
      (pathname === '/api/models' && req.method === 'GET') ||
      (pathname === '/api/prava/checkout/complete' && req.method === 'POST') ||
      (pathname === '/api/prava/checkout/attempts/active' && req.method === 'GET') ||
      /^\/api\/prava\/checkout\/attempts\/[^/]+(?:\/(confirm|reconcile))?$/.test(pathname)) {
    marketHandle(req, res)
    return true
  }
  return false
}

function serve(req, res) {
  // Market first (it has its own root). Everything else falls through to the dashboard.
  if (serveMarketPage(req, res)) return
  dashboardHandle(req, res)
}

http.createServer(serve).listen(PORT, () => {
  console.log(`Polished App running at http://localhost:${PORT}`)
  console.log(`  /        → Dashboard (cards, mandates, subscriptions, transactions, cart, price monitors)`)
  console.log(`  /market  → Market page (GIF commerce agent + prava_checkout)`)
})
