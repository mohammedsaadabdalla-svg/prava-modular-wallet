import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { handle as dashboardHandle } from './dashboard-page/server.mjs'
import { handle as marketHandle } from './market-page/server.js'

// Single polished-app server:
//   /          → Landing page (marketing)
//   /dashboard → Wallet dashboard
//   /market    → Commerce agent
// Dashboard API routes (cards/cart/monitors/transactions/mandates/subscriptions)
// and market API routes (/api/chat, /api/models) share this port.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const LANDING_HTML = path.resolve(__dirname, 'landing-page', 'index.html')
const APP_HTML = path.resolve(__dirname, 'app', 'index.html')
const MARKET_HTML = path.resolve(__dirname, 'market-page', 'index.html')
const ASSETS_DIR = path.resolve(__dirname, 'assets')

// The app shell owns these routes and switches views client-side, so each one
// is linkable and the back button works.
const APP_ROUTES = new Set(['/home', '/wallet', '/watchlist', '/cart', '/ledger'])

const PORT = Number(process.env.POLISHED_PORT || 3500)

const MIME = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
}

function sendHtml(res, file) {
  let html
  try {
    html = fs.readFileSync(file, 'utf-8')
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(html)
}

// Static assets (self-hosted fonts, icons). Path-traversal safe: the resolved
// target must stay inside ASSETS_DIR.
function serveAsset(pathname, res) {
  const rel = decodeURIComponent(pathname.slice('/assets/'.length))
  const target = path.resolve(ASSETS_DIR, rel)
  if (target !== ASSETS_DIR && !target.startsWith(ASSETS_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Forbidden')
    return
  }
  let data
  try {
    const stat = fs.statSync(target)
    if (!stat.isFile()) throw new Error('not a file')
    data = fs.readFileSync(target)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream'
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'public, max-age=31536000, immutable',
  })
  res.end(data)
}

function serveMarketApi(req, res, pathname) {
  if ((pathname === '/api/chat' && req.method === 'POST') ||
      (pathname === '/api/models' && req.method === 'GET') ||
      (pathname === '/api/providers' && req.method === 'GET') ||
      (pathname === '/api/health/checkout' && req.method === 'GET') ||
      (pathname === '/api/prava/checkout/complete' && req.method === 'POST') ||
      (pathname === '/api/prava/checkout/attempts/active' && req.method === 'GET') ||
      /^\/api\/prava\/checkout\/attempts\/[^/]+(?:\/(confirm|reconcile))?$/.test(pathname)) {
    marketHandle(req, res)
    return true
  }
  return false
}

function serve(req, res) {
  const urlStr = req.url || '/'
  const qIdx = urlStr.indexOf('?')
  const pathname = qIdx >= 0 ? urlStr.slice(0, qIdx) : urlStr

  if (req.method === 'GET' && pathname.startsWith('/assets/')) return serveAsset(pathname, res)

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    return sendHtml(res, LANDING_HTML)
  }
  // The old single-page dashboard split into the app shell's sections.
  if (req.method === 'GET' && (pathname === '/dashboard' || pathname === '/dashboard/')) {
    res.writeHead(302, { Location: '/home' })
    return res.end()
  }
  if (req.method === 'GET' && APP_ROUTES.has(pathname.replace(/\/+$/, '') || '/home')) {
    return sendHtml(res, APP_HTML)
  }
  if (req.method === 'GET' && (pathname === '/market' || pathname === '/market/')) {
    return sendHtml(res, MARKET_HTML)
  }

  if (serveMarketApi(req, res, pathname)) return

  // Everything else (dashboard API routes) falls through.
  dashboardHandle(req, res)
}

http.createServer(serve).listen(PORT, () => {
  console.log(`Polished App running at http://localhost:${PORT}`)
  console.log(`  /           → Landing page`)
  console.log(`  /home       → App shell: Home, Wallet, Watchlist, Cart, Ledger`)
  console.log(`  /market     → Commerce agent`)
  console.log(`  /dashboard  → redirects to /home`)
})
