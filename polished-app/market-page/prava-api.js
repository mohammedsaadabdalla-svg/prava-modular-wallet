import https from 'node:https'
import cfg from './config.js'

export function apiReq(method, urlPath, body) {
  return new Promise((resolve) => {
    const url = new URL(urlPath, cfg.apiBase)
    const headers = { 'Authorization': 'Bearer ' + cfg.secretKey }
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json'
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
        const responseId = res.headers['x-response-id'] || res.headers['x-request-id'] || null
        try { finish({ status: res.statusCode, body: JSON.parse(data), responseId }) }
        catch { finish({ status: res.statusCode, body: data, responseId }) }
      })
    })
    req.setTimeout(30_000, () => req.destroy(new Error('Prava API request timed out after 30 seconds')))
    req.on('error', (err) => finish({ status: 0, error: err.message }))
    if (body !== undefined && body !== null) req.write(JSON.stringify(body))
    req.end()
  })
}

function apiError(response, fallback) {
  const body = response.body
  const nested = typeof body === 'object' && body ? (body.error || {}) : {}
  const status = Number(response.status || 0)
  return {
    message: nested.message || body?.message || response.error || `${fallback} (HTTP ${status})`,
    code: nested.code || body?.code || null,
    status,
    response_id: response.responseId || null,
    retryable: status === 0 || status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504,
  }
}

// ── Cards (reusable wallet) ────────────────────────────────
export async function listCards() {
  const r = await apiReq('GET', `/v1/listCards?customer_id=${cfg.customerId}&status=active`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to list cards' }
  return { success: true, data: r.body.cards || [] }
}

export async function deleteCard(cardId, reason = 'OTHER') {
  const r = await apiReq('POST', '/v1/deleteCard', { customer_id: cfg.customerId, card_id: cardId, reason })
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to delete card' }
  return { success: true, data: r.body }
}

export async function createEnrollSession() {
  const r = await apiReq('POST', '/v1/sessions', {
    user_id: cfg.customerId,
    user_email: cfg.customerEmail,
    total_amount: '0.00',
    currency: 'USD',
    integration_type: 'embedding',
    purchase_context: [{
      merchant_details: { name: 'wallet', url: cfg.merchant.url, country_code_iso2: cfg.merchant.country },
      product_details: [{ description: 'Card Enrollment', unit_price: '0.00', quantity: 1 }],
    }],
  })
  if (r.status !== 201) return { success: false, error: r.body?.error?.message || 'Failed to create enrollment session' }
  return { success: true, data: r.body }
}

// ── Payment sessions (checkout) ────────────────────────────
export async function createSession({ totalAmount, currency = 'USD', merchant, product, description = null, cardId = null }) {
  const payload = {
    user_id: cfg.customerId,
    user_email: cfg.customerEmail,
    total_amount: totalAmount,
    currency,
    integration_type: 'full_checkout',
    purchase_context: [{
      merchant_details: merchant || { name: cfg.merchant.name, url: cfg.merchant.url, country_code_iso2: cfg.merchant.country },
      product_details: product || [{ description: description || 'Order', unit_price: totalAmount, quantity: 1 }],
    }],
  }
  if (cardId) payload.card = { card_id: cardId }
  const r = await apiReq('POST', '/v1/sessions', payload)
  if (r.status !== 201) return { success: false, error: apiError(r, 'Failed to create session') }
  return { success: true, data: r.body }
}

export async function getPaymentResult(sessionId) {
  const r = await apiReq('GET', `/v1/sessions/${sessionId}/payment-result`)
  if (r.status !== 200) return { success: false, error: apiError(r, 'Failed to get payment result') }
  return { success: true, data: r.body }
}

// Report the terminal outcome after a tokenized checkout. The Browser Harness
// may already have done this internally; INVALID_STATE is therefore recorded
// as diagnostics instead of overturning a merchant-confirmed paid result.
export async function reportPaymentStatus(sessionId, txnRefId, txnStatus, details = {}) {
  const r = await apiReq('POST', `/v1/sessions/${sessionId}/report-status`, {
    txn_ref_id: txnRefId,
    txn_status: txnStatus,
    ...(details.authorization_code ? { authorization_code: details.authorization_code } : {}),
    ...(details.response_code ? { response_code: details.response_code } : {}),
    ...(details.amount_paid ? { amount_paid: details.amount_paid } : {}),
  })
  if (r.status !== 200) return { success: false, error: apiError(r, 'Failed to report checkout result') }
  return { success: true, data: r.body }
}

export async function revokeSession(sessionId) {
  const r = await apiReq('POST', `/v1/sessions/${sessionId}/revoke`)
  if (r.status !== 200) return { success: false, error: apiError(r, 'Failed to revoke payment session') }
  return { success: true, data: r.body }
}

// ── Mandates ──────────────────────────────────────────────
export async function listMandates() {
  const r = await apiReq('GET', `/v1/mandates?customer_id=${cfg.customerId}&standing_only=true`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to list mandates' }
  return { success: true, data: r.body.mandates || [] }
}

export async function getMandate(mandateId) {
  const r = await apiReq('GET', `/v1/mandates/${mandateId}`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to get mandate' }
  return { success: true, data: r.body }
}

export async function mandateLifecycle(action, mandateId) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/${action}`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || `Failed to ${action} mandate` }
  return { success: true, data: r.body }
}
