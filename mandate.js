import { apiReq } from './index.js'
import cfg from './lib/sandbox-config.js'

export async function createMandateSetup(cardId) {
  const payload = {
    user_id: cfg.customerId,
    user_email: cfg.customerEmail,
    total_amount: cfg.mandateAmount,
    currency: cfg.testProduct.currency,
    integration_type: 'full_checkout',
    purchase_context: [{
      merchant_details: {
        name: cfg.merchant.name,
        url: cfg.merchant.url,
        country_code_iso2: cfg.merchant.country,
      },
      product_details: [{
        description: cfg.testProduct.name,
        unit_price: cfg.mandateAmount,
        quantity: 1,
      }],
    }],
    mandate_setup: {
      intent: 'mandate_setup',
      recurring_frequency: 'monthly',
      merchant_scope: 'listed',
      max_charges: cfg.mandateMaxCharges,
    },
  }
  if (cardId) payload.card = { card_id: cardId }

  const r = await apiReq('POST', '/v1/sessions', payload)
  if (r.status !== 201) return { success: false, error: r.body?.error?.message || 'Failed to create mandate setup' }
  return { success: true, data: r.body }
}

export async function getSessionResult(sessionId) {
  const r = await apiReq('GET', `/v1/sessions/${sessionId}/payment-result`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to get result' }
  return { success: true, data: r.body }
}

export async function chargeMandate(mandateId, amount) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/charge`, {
    amount: amount || cfg.testProduct.price,
    reference: 'ch_' + Date.now(),
  })
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to charge mandate' }
  return { success: true, data: r.body }
}

export async function reportCharge(mandateId, txnId, status, amount) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/charges/${txnId}/report`, {
    txn_status: status || 'APPROVED',
    txn_type: 'PURCHASE',
    authorization_code: 'SANDBOX_OK',
    response_code: '00',
    amount_paid: amount || cfg.testProduct.price,
  })
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to report charge' }
  return { success: true, data: r.body }
}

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

export async function cancelMandate(mandateId) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/cancel`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to cancel mandate' }
  return { success: true, data: r.body }
}

export async function pauseMandate(mandateId) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/pause`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to pause mandate' }
  return { success: true, data: r.body }
}

export async function resumeMandate(mandateId) {
  const r = await apiReq('POST', `/v1/mandates/${mandateId}/resume`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to resume mandate' }
  return { success: true, data: r.body }
}
