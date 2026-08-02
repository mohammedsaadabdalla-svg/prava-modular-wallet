import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import cfg from './config.js'
import db from './db.js'
import * as prava from './prava-api.js'
import * as ucp from './ucp.js'
import * as wallet from './wallet.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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

  // This module is the wallet API. The UI is served by the app shell in
  // ../server.mjs, which owns /home, /wallet, /watchlist, /cart and /ledger.
  if (pathname === '/' && method === 'GET') {
    res.writeHead(302, { Location: '/home' })
    res.end()
    return
  }

  // ── Cards (wallet) ──
  if (pathname === '/api/cards' && method === 'GET') {
    const r = await prava.listCards(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/cards/enroll' && method === 'POST') {
    const r = await prava.createEnrollSession(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/cards/delete' && method === 'POST') {
    const b = await readBody(req)
    const r = await prava.deleteCard(b.card_id, b.reason || 'OTHER')
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Mandates (one_time only — recurrent ones are subscriptions) ──
  if (pathname === '/api/mandates' && method === 'GET') {
    const r = await prava.listMandates()
    if (!r.success) return fail(res, 500, r.error)
    const oneTime = r.data.filter(m => !m.recurringFrequency || m.recurringFrequency === 'one_time')
    return ok(res, oneTime)
  }

  // ── Create a mandate (setup session → passkey approval → standing mandate) ──
  if (pathname === '/api/mandate/create' && method === 'POST') {
    const b = await readBody(req)
    const mandate = {
      intent: 'mandate_setup',
      recurring_frequency: b.recurring_frequency || 'one_time',
      merchant_scope: b.merchant_scope || 'listed',
      max_charges: b.max_charges ?? 10,
    }
    if (b.valid_until) mandate.valid_until = b.valid_until
    const amount = b.amount || '10.00'
    const currency = b.currency || 'USD'
    const r = await prava.createSession({
      totalAmount: amount,
      currency,
      cardId: b.card_id || null,
      description: b.description || null,
      mandate,
      merchant: {
        name: cfg.merchant.name,
        url: cfg.merchant.url,
        country_code_iso2: cfg.merchant.country,
        ...(b.merchant_category_code ? { category_code: b.merchant_category_code } : {}),
        ...(b.merchant_category ? { category: b.merchant_category } : {}),
      },
      product: b.product_id ? [{ description: b.description || 'Order', unit_price: amount, quantity: b.quantity || 1, product_id: b.product_id }]
        : [{ description: b.description || 'Order', unit_price: amount, quantity: b.quantity || 1 }],
      userPhone: b.user_phone || null,
      userCountry: b.user_country_code_iso2 || null,
      externalOrderRef: b.external_order_ref || null,
      callbackUrl: b.callback_url || null,
      effectiveUntilMinutes: b.effective_until_minutes || null,
      vaultRefId: b.vault_ref_id || null,
    })
    if (r.success) {
      db.addTransaction({
        txn_id: 'mandate_' + Date.now(),
        user_id: cfg.customerId,
        type: 'mandate_charge',
        merchant: cfg.merchant.name,
        description: 'Mandate setup: ' + (b.recurring_frequency || 'one_time'),
        amount,
        currency,
        status: 'PENDING',
        card_last4: null,
        source: 'local',
        created_at: new Date().toISOString(),
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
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

  // ── Cart ──
  if (pathname === '/api/cart' && method === 'GET') {
    const items = db.listCart(cfg.customerId)
    const merchants = {}
    let grandTotal = 0
    for (const it of items) {
      const amt = (Number(it.unit_price) || 0) * (it.quantity || 1)
      grandTotal += amt
      const m = it.seller_domain || 'unknown'
      merchants[m] = merchants[m] || { seller_domain: m, items: [], subtotal: 0 }
      merchants[m].items.push(it)
      merchants[m].subtotal += amt
    }
    return ok(res, { items, merchants: Object.values(merchants), grand_total: grandTotal.toFixed(2), currency: items[0]?.currency || 'USD' })
  }
  if (pathname === '/api/cart' && method === 'POST') {
    const b = await readBody(req)
    if (!b.variant_id || !b.title || !b.unit_price) return fail(res, 400, 'variant_id, title, and unit_price required')
    const item = db.addCartItem(cfg.customerId, {
      variant_id: b.variant_id,
      title: b.title,
      unit_price: String(b.unit_price),
      currency: b.currency || 'USD',
      quantity: b.quantity || 1,
      seller_domain: b.seller_domain || null,
      image_url: b.image_url || null,
      product_id: b.product_id || null,
    })
    return ok(res, item)
  }
  if (pathname === '/api/cart' && method === 'DELETE') {
    return ok(res, db.clearCart(cfg.customerId))
  }
  const cartItemMatch = pathname.match(/^\/api\/cart\/(\d+)$/)
  if (cartItemMatch && method === 'PATCH') {
    const b = await readBody(req)
    const r = db.updateCartQuantity(Number(cartItemMatch[1]), Number(b.quantity), cfg.customerId)
    return r ? ok(res, r) : fail(res, 404, 'Cart item not found')
  }
  if (cartItemMatch && method === 'DELETE') {
    return ok(res, db.removeCartItem(Number(cartItemMatch[1]), cfg.customerId))
  }

  // ── Price monitors ──
  if (pathname === '/api/monitors' && method === 'GET') {
    return ok(res, db.listMonitors(cfg.customerId))
  }
  if (pathname === '/api/monitors' && method === 'POST') {
    const b = await readBody(req)
    if (!b.variant_id || !b.title || !b.seller_domain) return fail(res, 400, 'variant_id, title, and seller_domain required')
    const m = db.addMonitor(cfg.customerId, {
      variant_id: b.variant_id,
      product_id: b.product_id || null,
      title: b.title,
      seller_domain: b.seller_domain,
      image_url: b.image_url || null,
      currency: b.currency || 'USD',
      initial_price: b.initial_price ?? b.last_price ?? null,
      last_price: b.last_price ?? b.initial_price ?? null,
    })
    return ok(res, m)
  }
  const monitorMatch = pathname.match(/^\/api\/monitors\/(\d+)(?:\/(refresh|checkout))?$/)
  if (monitorMatch) {
    const id = Number(monitorMatch[1])
    const action = monitorMatch[2]
    const monitor = db.getMonitor(id, cfg.customerId)
    if (!monitor) return fail(res, 404, 'Monitor not found')

    // ── Refresh: poll the live price from Shopify UCP ──
    if (action === 'refresh' && method === 'POST') {
      const r = await ucp.getProduct(monitor.product_id || monitor.variant_id, { shipsTo: 'US' })
      if (!r.success) return fail(res, 502, r.error)
      const variant = r.data.variants?.find(v => v.id === monitor.variant_id) || r.data.variants?.[0]
      const live = variant?.price ?? r.data.price_range?.min ?? null
      const updated = db.updateMonitorPrice(id, live, cfg.customerId)
      return ok(res, { ...updated, live_price: live, available: variant?.available ?? null })
    }

    // ── Checkout: quote (Browser Harness opens merchant checkout), mint a Prava
    //    payment session for the locked total, return approval_url for the user.
    if (action === 'checkout' && method === 'POST') {
      const addr = await wallet.listAddresses()
      if (!addr.success) return fail(res, 502, addr.error)
      if (!addr.data.some(a => a.isDefault)) return fail(res, 400, 'No default delivery address — add one in the Prava dashboard (or the CLI). Quote/checkout require it.')
      const quote = await wallet.shopQuote(monitor.variant_id, monitor.seller_domain, { quantity: 1 })
      if (!quote.success) return fail(res, 502, quote.error)
      const total = quote.data.final_price?.amount
      const currency = quote.data.final_price?.currency || 'USD'
      // Mint the payment session for the binding total
      const sess = await prava.createSession({
        totalAmount: total,
        currency,
        merchant: { name: monitor.seller_domain, url: 'https://' + monitor.seller_domain, country_code_iso2: 'US' },
        product: [{ description: monitor.title, unit_price: total, quantity: 1 }],
      })
      if (!sess.success) return fail(res, 502, 'Session mint failed: ' + sess.error)
      // approval URL = hosted iframe with session_token (hosted flow)
      const approvalUrl = new URL(sess.data.iframe_url)
      approvalUrl.searchParams.set('session_token', sess.data.session_token)
      // Record the checkout attempt as a transaction
      db.addTransaction({
        txn_id: 'monitor_' + id + '_' + Date.now(),
        user_id: cfg.customerId,
        type: 'one_time',
        merchant: monitor.seller_domain,
        description: 'Auto-checkout: ' + monitor.title,
        amount: total,
        currency,
        status: 'PENDING',
        card_last4: null,
        source: 'local',
        created_at: new Date().toISOString(),
      })
      return ok(res, {
        monitor_id: id,
        session_id: sess.data.session_id,
        approval_url: approvalUrl.toString(),
        checkout_session_id: quote.data.checkout_session_id,
        final_price: quote.data.final_price,
        price_breakdown: quote.data.price_breakdown,
        selected_shipping: quote.data.selected_shipping,
        expires_at: sess.data.expires_at || quote.data.expires_at,
        note: 'Open the approval_url and approve with your passkey. The dashboard then pays the merchant automatically.',
      })
    }

    // ── Delete monitor ──
    if (!action && method === 'DELETE') return ok(res, db.removeMonitor(id, cfg.customerId))
  }

  // ── Complete an auto-checkout: poll the approved session for the token, then pay
  //    the quoted merchant checkout via the Browser Harness.
  if (pathname === '/api/monitors/checkout/complete' && method === 'POST') {
    const b = await readBody(req)
    if (!b.session_id || !b.checkout_session_id) return fail(res, 400, 'session_id and checkout_session_id required')
    const pr = await prava.getPaymentResult(b.session_id)
    if (!pr.success) return fail(res, 502, pr.error)
    const status = pr.data.status
    if (status === 'pending' || status === 'processing') return ok(res, { status: 'awaiting_approval', message: 'User has not approved yet. Poll again after they complete the passkey/OTP.' })
    if (status === 'failed' || status === 'expired') return fail(res, 400, 'Session ' + status)
    const txn = pr.data.transactions?.[0]?.line_items?.[0]
    const token = txn?.token
    const cryptogram = txn?.dynamic_cvv
    if (!token || !cryptogram) return fail(res, 502, 'No credentials ready (status ' + status + ')')
    const credentials = { token, cryptogram }
    if (txn?.expiry_month) credentials.expiry_month = txn.expiry_month
    if (txn?.expiry_year) credentials.expiry_year = txn.expiry_year
    const r = await wallet.shopCheckout(b.checkout_session_id, credentials)
    if (r.success) {
      db.addTransaction({
        txn_id: 'checkout_' + Date.now(),
        user_id: cfg.customerId,
        type: 'one_time',
        merchant: b.merchant || 'Auto-checkout',
        description: b.description || 'Completed auto-checkout',
        amount: b.amount || r.data?.amount?.amount || null,
        currency: b.currency || r.data?.amount?.currency || 'USD',
        status: 'APPROVED',
        card_last4: null,
        source: 'local',
        created_at: new Date().toISOString(),
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 502, r.error)
  }

  fail(res, 404, 'Not found')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  http.createServer(handle).listen(cfg.port, () => {
    console.log(`Polished Dashboard running at http://localhost:${cfg.port}`)
    console.log(`  cards / mandates / subscriptions / transactions / cart`)
  })
}

export { handle }
