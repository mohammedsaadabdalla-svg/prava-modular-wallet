import https from 'node:https'
import fs from 'node:fs'
import { createPrivateKey, sign } from 'node:crypto'

import cfg from './config.js'

// Agent-signed client for the Prava WALLET API (pay-api.prava.space).
// The Browser Harness checkout (shop quote → shop checkout) lives on this API and
// requires Ed25519 request signing with the linked agent's key (~/.prava/agent.json),
// NOT the merchant secret key.

let agent = null
export function getAgent() {
  if (agent) return agent
  try {
    const raw = JSON.parse(fs.readFileSync(cfg.agentStatePath, 'utf-8'))
    if (!raw.linked || !raw.agentId || !raw.privateKey) return null
    agent = { agentId: raw.agentId, privateKey: raw.privateKey }
    return agent
  } catch {
    return null
  }
}

function signRequest(privateKeyBase64, timestamp, body) {
  const key = createPrivateKey({ key: Buffer.from(privateKeyBase64, 'base64'), format: 'der', type: 'pkcs8' })
  return sign(null, Buffer.from(timestamp + body), key).toString('base64')
}

export function walletReq(method, urlPath, body) {
  return new Promise((resolve) => {
    const a = getAgent()
    if (!a) { resolve({ status: 0, error: 'No linked agent — run prava setup first' }); return }
    const bodyStr = body !== undefined ? JSON.stringify(body) : ''
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const signature = signRequest(a.privateKey, timestamp, bodyStr)
    const url = new URL(urlPath, cfg.walletApiUrl)
    const headers = {
      'Content-Type': 'application/json',
      'X-Agent-Id': a.agentId,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
      'X-Skill-Name': 'prava-shopping',
    }
    const opts = { method, hostname: url.hostname, port: url.port, path: url.pathname + url.search, headers }
    const req = https.request(opts, (res) => {
      let data = ''
      res.on('data', (c) => data += c)
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }) }
        catch { resolve({ status: res.statusCode, body: data }) }
      })
    })
    req.on('error', (err) => resolve({ status: 0, error: err.message }))
    if (bodyStr) req.write(bodyStr)
    req.end()
  })
}

// Open a live merchant checkout and lock the binding total (Browser Harness step 1).
export async function shopQuote(variantId, merchantDomain, { quantity = 1, addressId = null } = {}) {
  const r = await walletReq('POST', '/v1/wallet/shop/quote', {
    variant_id: variantId,
    merchantDomain,
    quantity,
    ...(addressId ? { address_id: addressId } : {}),
  })
  if (r.status !== 200 || r.body?.success === false) {
    return { success: false, error: r.body?.error?.message || pickError(r.body) || `Quote failed (HTTP ${r.status})` }
  }
  return { success: true, data: r.body.data }
}

// Complete the checkout with the one-time credentials (Browser Harness step 2).
export async function shopCheckout(checkoutSessionId, credentials) {
  const r = await walletReq('POST', '/v1/wallet/shop/checkout', { checkout_session_id: checkoutSessionId, credentials })
  const d = r.body?.data || {}
  if (r.status === 200 && r.body?.success === true && d.status === 'paid') {
    return { success: true, data: { status: d.status, amount: d.amount, order_id: d.order_id, env: r.body?.env ?? null } }
  }
  return { success: false, error: d.failure_reason || pickError(r.body) || `Checkout ${d.status || 'failed'} (HTTP ${r.status})`, data: d }
}

// Check there's a default delivery address (quote requires one).
export async function listAddresses() {
  const r = await walletReq('POST', '/v1/wallet/shop/addresses/list', {})
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to list addresses' }
  return { success: true, data: r.body.addresses || [], has_phone: !!r.body.has_phone }
}

function pickError(body) {
  if (!body) return null
  if (typeof body === 'object' && body.error?.message) return body.error.message
  if (typeof body === 'object' && body.message) return body.message
  return null
}
