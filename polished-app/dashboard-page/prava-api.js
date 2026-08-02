import https from 'node:https'
import cfg from './config.js'

export function apiReq(method, urlPath, body) {
  return new Promise((resolve) => {
    const url = new URL(urlPath, cfg.apiBase)
    const headers = { 'Authorization': 'Bearer ' + cfg.secretKey }
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json'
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
    if (body !== undefined && body !== null) req.write(JSON.stringify(body))
    req.end()
  })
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
export async function createSession({
  totalAmount, currency = 'USD', merchant, product, description = null, cardId = null,
  mandate = null, userPhone = null, userCountry = null, externalOrderRef = null,
  callbackUrl = null, effectiveUntilMinutes = null, vaultRefId = null,
}) {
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
  else if (vaultRefId) payload.card = { vault_ref_id: vaultRefId }
  if (userPhone) payload.user_phone = userPhone
  if (userCountry) payload.user_country_code_iso2 = userCountry
  if (externalOrderRef) payload.external_order_ref = externalOrderRef
  if (callbackUrl) payload.callback_url = callbackUrl
  if (effectiveUntilMinutes) payload.purchase_context[0].effective_until_minutes = effectiveUntilMinutes
  if (mandate) payload.mandate_setup = mandate
  const r = await apiReq('POST', '/v1/sessions', payload)
  if (r.status !== 201) return { success: false, error: r.body?.error?.message || `Failed to create session (${r.status})` }
  return { success: true, data: r.body }
}

export async function getPaymentResult(sessionId) {
  const r = await apiReq('GET', `/v1/sessions/${sessionId}/payment-result`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to get payment result' }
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
