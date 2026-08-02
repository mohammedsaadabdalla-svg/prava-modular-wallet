import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import cfg from './config.js'
import db from './db.js'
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

  // ── Transaction history ──
  // Merge the local ledger with live mandate charge history (charges[] per mandate).
  if (pathname === '/api/transactions' && method === 'GET') {
    const local = db.listTransactions(cfg.customerId, 200)
    const byKey = new Map()
    for (const t of local) if (t.created_at && !isNaN(Date.parse(t.created_at))) byKey.set(t.txn_id, t)

    const mandates = await prava.listMandates()
    if (mandates.success) {
      for (const m of mandates.data) {
        const one = await prava.getMandate(m.id)
        if (one.success && one.data.charges?.length) {
          for (const ch of one.data.charges) {
            const ts = ch.createdAt || ch.created_at || ch.timestamp
            if (!ts || isNaN(Date.parse(ts))) continue
            const key = 'prava_' + (ch.transactionId || ch.id)
            byKey.set(key, {
              txn_id: key,
              user_id: cfg.customerId,
              type: 'mandate_charge',
              merchant: m.merchantName || 'Test Mart',
              description: `Recurring — ${m.recurringFrequency}${ch.reference ? ' · ' + ch.reference : ''}`,
              amount: ch.amount ?? ch.chargedAmount ?? null,
              currency: ch.currency || m.currency || 'USD',
              status: (ch.status || 'APPROVED').toUpperCase(),
              card_last4: ch.cardLast4 || m.cardLast4 || null,
              source: 'prava',
              created_at: ts,
            })
          }
        }
      }
    }

    const merged = [...byKey.values()]
      .filter(t => t.created_at && !isNaN(Date.parse(t.created_at)))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    return ok(res, merged)
  }

  // ── Record a local transaction (e.g. after a buy settles in the full-app) ──
  if (pathname === '/api/transactions' && method === 'POST') {
    const b = await readBody(req)
    if (!b.amount) return fail(res, 400, 'amount required')
    const t = db.addTransaction({
      txn_id: b.txn_id || 'txn_' + Date.now(),
      user_id: cfg.customerId,
      type: b.type || 'one_time',
      merchant: b.merchant || cfg.merchant.name,
      description: b.description || 'Purchase',
      amount: b.amount,
      currency: b.currency || 'USD',
      status: b.status || 'APPROVED',
      card_last4: b.card_last4 || null,
      source: b.source || 'local',
      created_at: b.created_at || new Date().toISOString(),
    })
    return ok(res, t)
  }

  fail(res, 404, 'Not found')
}

http.createServer(handle).listen(cfg.port, () => {
  console.log(`Polished Dashboard running at http://localhost:${cfg.port}`)
  console.log(`  cards / mandates / subscriptions / transactions`)
})
