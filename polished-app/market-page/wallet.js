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

// Why the agent is unusable, for the readiness preflight.
export function agentStatus() {
  const path = cfg.agentStatePath
  let raw = null
  try { raw = JSON.parse(fs.readFileSync(path, 'utf-8')) } catch (e) {
    return { linked: false, path, reason: e.code === 'ENOENT' ? 'missing' : 'unreadable' }
  }
  if (!raw.linked) return { linked: false, path, reason: 'not-approved' }
  if (!raw.agentId || !raw.privateKey) return { linked: false, path, reason: 'incomplete' }
  return { linked: true, path, agentId: raw.agentId }
}

function signRequest(privateKeyBase64, timestamp, body) {
  const key = createPrivateKey({ key: Buffer.from(privateKeyBase64, 'base64'), format: 'der', type: 'pkcs8' })
  return sign(null, Buffer.from(timestamp + body), key).toString('base64')
}

export function walletReq(method, urlPath, body) {
  return new Promise((resolve) => {
    const a = getAgent()
    // Coded, because this is a setup problem the operator can fix, not a
    // transient failure that retrying will clear.
    if (!a) {
      resolve({ status: 0, code: 'AGENT_NOT_LINKED', error: 'No linked agent — run prava setup first' })
      return
    }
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
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const req = https.request(opts, (res) => {
      let data = ''
      res.on('data', (c) => data += c)
      res.on('end', () => {
        const responseId = res.headers['x-response-id'] || res.headers['x-request-id'] || res.headers['trace-id'] || null
        try { finish({ status: res.statusCode, body: JSON.parse(data), responseId }) }
        catch { finish({ status: res.statusCode, body: data, responseId }) }
      })
    })
    // Merchant checkout can take 20–40 seconds. Keep a bounded server-side
    // deadline rather than leaving a browser request hanging indefinitely.
    req.setTimeout(45_000, () => req.destroy(new Error('Wallet request timed out after 45 seconds')))
    req.on('error', (err) => finish({ status: 0, error: err.message }))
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
    return { success: false, error: safeError(r, 'Quote failed') }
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
  return { success: false, error: safeError(r, `Checkout ${d.status || 'failed'}`), data: d }
}

// Check there's a default delivery address (quote requires one).
export async function listAddresses() {
  const r = await walletReq('POST', '/v1/wallet/shop/addresses/list', {})
  if (r.status !== 200) return { success: false, error: safeError(r, 'Failed to list addresses') }
  return { success: true, data: r.body.addresses || [], has_phone: !!r.body.has_phone }
}

function safeError(response, fallback) {
  const body = response.body
  const nested = typeof body === 'object' && body ? (body.error || body.data?.error || {}) : {}
  const message = nested.message || body?.message || body?.data?.failure_reason || response.error || `${fallback} (HTTP ${response.status || 0})`
  const code = nested.code || body?.code || response.code || null
  const status = Number(response.status || 0)
  return {
    message,
    code,
    status,
    response_id: response.responseId || null,
    retryable: status === 0 || status === 408 || status === 429 || status === 502 || status === 503 || status === 504,
  }
}
