import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import cfg from './config.js'
import * as prava from './prava-api.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HTML_PATH = path.resolve(__dirname, 'index.html')

function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => data += c)
    req.on('end', () => { try { resolve(JSON.parse(data)) } catch { resolve({}) } })
  })
}

function ok(res, data) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
function fail(res, status, msg) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: msg })) }

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  const pathname = url.pathname
  const method = req.method

  if (pathname === '/' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(fs.readFileSync(HTML_PATH, 'utf-8'))
    return
  }

  // ── Cards (wallet) ──
  if (pathname === '/api/cards' && method === 'GET') {
    const r = await prava.listCards(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Mandates (all standing) ──
  if (pathname === '/api/mandates' && method === 'GET') {
    const r = await prava.listMandates(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Recurrent mandates (subscriptions) ──
  // Recurring frequency != one_time and standing. Includes their charge history.
  if (pathname === '/api/subscriptions' && method === 'GET') {
    const r = await prava.listMandates()
    if (!r.success) return fail(res, 500, r.error)
    const subs = []
    for (const m of r.data) {
      if (m.recurringFrequency && m.recurringFrequency !== 'one_time') {
        const one = await prava.getMandate(m.id)
        subs.push({ ...(one.success ? one.data : m) })
      }
    }
    return ok(res, subs)
  }

  fail(res, 404, 'Not found')
}

http.createServer(handle).listen(cfg.port, () => {
  console.log(`Polished Dashboard running at http://localhost:${cfg.port}`)
  console.log(`  cards / mandates / subscriptions`)
})
