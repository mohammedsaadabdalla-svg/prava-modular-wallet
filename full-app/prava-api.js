import https from 'node:https'
import cfg from './config.js'

// REST API client for Prava Payments (sandbox.api.prava.space)
// Covers: card enrollment, mandate setup/lifecycle, payment sessions (approve-a-buy), payment status.

export function apiReq(method, urlPath, body) {
  return new Promise((resolve) => {
    const url = new URL(urlPath, cfg.apiBase)
    const headers = {
      'Authorization': 'Bearer ' + cfg.secretKey,
    }
    // Only set Content-Type when there is a body — the API rejects an empty
    // JSON body on POST (e.g. mandate lifecycle cancel/pause/resume).
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json'
    }
    const opts = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers,
    }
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

// ── Payment / Mandate / Enrollment sessions ────────────────────────────────
// Creates a session. intent = 'checkout' (charge now) | 'mandate_setup' (authorize-only)
// integration_type = 'full_checkout' (hosted) | 'embedding' (SDK iframe)
//
// Exposes the FULL set of valid Create Session fields, split into:
//  · HIGH-LEVEL CONTEXT  — top-level request fields (user, order, callback)
//  · SPECIFIC CONTEXT    — purchase_context[] fields (merchant, product, mandate block)
export async function createSession({
  // high-level: identity / order
  intent = 'checkout',
  integrationType = 'full_checkout',
  totalAmount,
  currency = 'USD',
  userPhone = null,
  userCountry = null,
  externalOrderRef = null,
  description = null,
  callbackUrl = null,
  // high-level: card (card_id OR vault_ref_id)
  cardId = null,
  vaultRefId = null,
  // specific context: mandate block
  mandate = null,
  // specific context: merchant / product (defaults from config)
  merchant = null,
  product = null,
  effectiveUntilMinutes = null,
}) {
  const m = merchant || {
    name: cfg.merchant.name,
    url: cfg.merchant.url,
    country_code_iso2: cfg.merchant.country,
  }
  const payload = {
    user_id: cfg.customerId,
    user_email: cfg.customerEmail,
    total_amount: totalAmount,
    currency,
    integration_type: integrationType,
    purchase_context: [{
      merchant_details: m,
      product_details: product || [{
        description: 'Order',
        unit_price: totalAmount,
        quantity: 1,
      }],
    }],
  }
  // high-level optional
  if (userPhone) payload.user_phone = userPhone
  if (userCountry) payload.user_country_code_iso2 = userCountry
  if (externalOrderRef) payload.external_order_ref = externalOrderRef
  if (description) payload.description = description
  if (callbackUrl) payload.callback_url = callbackUrl
  // card: card_id wins over vault_ref_id (per spec)
  if (cardId) payload.card = { card_id: cardId }
  else if (vaultRefId) payload.card = { vault_ref_id: vaultRefId }
  // purchase_context optional: effective window
  if (effectiveUntilMinutes) {
    payload.purchase_context[0].effective_until_minutes = effectiveUntilMinutes
  }
  // mandate block
  if (intent === 'mandate_setup') {
    payload.mandate_setup = mandate || {
      intent: 'mandate_setup',
      recurring_frequency: 'monthly',
      merchant_scope: 'listed',
      max_charges: cfg.mandateMaxCharges,
    }
  }

  const r = await apiReq('POST', '/v1/sessions', payload)
  if (r.status !== 201) return { success: false, error: r.body?.error?.message || `Failed to create session (${r.status})` }
  return { success: true, data: r.body }
}

// Poll a session for completion / credentials. This is the "view payment status" step.
export async function getPaymentResult(sessionId) {
  const r = await apiReq('GET', `/v1/sessions/${sessionId}/payment-result`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to get payment result' }
  return { success: true, data: r.body }
}

export async function revokeSession(sessionId) {
  const r = await apiReq('POST', `/v1/sessions/${sessionId}/revoke`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to revoke session' }
  return { success: true, data: r.body }
}

// Report the outcome of a one-time payment session — the settlement step
// (lifecycle step 5). Always call after attempting the merchant checkout.
// Report DECLINED if the token was used but the checkout failed.
export async function reportSessionStatus(sessionId, {
  txnRefId,
  txnStatus = 'APPROVED', // APPROVED | DECLINED
  txnType = 'PURCHASE',
  authorizationCode = 'SANDBOX_OK',
  responseCode = '00',
  amountPaid = null,
  productStatuses = null,
}) {
  if (!txnRefId) return { success: false, error: 'txn_ref_id required (from payment-result line item)' }
  const body = {
    txn_ref_id: txnRefId,
    txn_status: txnStatus,
    txn_type: txnType,
    authorization_code: authorizationCode,
    response_code: responseCode,
    ...(amountPaid ? { amount_paid: amountPaid } : {}),
    ...(productStatuses ? { product_statuses: productStatuses } : {}),
  }
  const r = await apiReq('POST', `/v1/sessions/${sessionId}/report-status`, body)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to report session status' }
  return { success: true, data: r.body }
}

// ── Cards (reusable wallet) ────────────────────────────────────────────────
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

// ── Mandates ───────────────────────────────────────────────────────────────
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

export async function chargeMandate(mandateId, amount, reference) {
  const body = { amount: amount || cfg.mandateAmount }
  // reference is the idempotency key — same mandateId + reference returns the
  // original charge (deduplicated: true). Only send when the caller supplies one;
  // no Date.now() default, so callers control the key.
  if (reference) body.reference = reference
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/charge`, body)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to charge mandate' }
  return { success: true, data: r.body }
}

export async function reportCharge(mandateId, txnId, status, amount, { txnType = 'PURCHASE', authorizationCode = 'SANDBOX_OK', responseCode = '00' } = {}) {
  const body = {
    txn_status: status || 'APPROVED',
    txn_type: txnType,
    authorization_code: authorizationCode,
    response_code: responseCode,
  }
  // Only send amount_paid when the actual charged amount is known — never
  // silently substitute the config default (mis-settles charges).
  if (amount !== undefined && amount !== null) body.amount_paid = amount
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/charges/${txnId}/report`, body)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to report charge' }
  return { success: true, data: r.body }
}

export async function mandateLifecycle(action, mandateId) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/${action}`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || `Failed to ${action} mandate` }
  return { success: true, data: r.body }
}
