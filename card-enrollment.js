import { apiReq } from './index.js'
import cfg from './lib/sandbox-config.js'

const CUSTOMER_ID = 'demo_user_001'
const CUSTOMER_EMAIL = 'demo@example.com'

export async function listCards() {
  const r = await apiReq('GET', `/v1/listCards?customer_id=${CUSTOMER_ID}&status=active`)
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to list cards' }
  return { success: true, data: r.body.cards || [] }
}

export async function deleteCard(cardId) {
  const r = await apiReq('POST', '/v1/deleteCard', { customer_id: CUSTOMER_ID, card_id: cardId })
  if (r.status !== 200) return { success: false, error: r.body?.error?.message || 'Failed to delete card' }
  return { success: true, data: r.body }
}

export async function enrollCard() {
  const payload = {
    user_id: cfg.customerId,
    user_email: cfg.customerEmail,
    total_amount: '0.00',
    currency: 'USD',
    integration_type: 'full_checkout',
    purchase_context: [{
      merchant_details: {
        name: cfg.merchant.name,
        url: cfg.merchant.url,
        country_code_iso2: cfg.merchant.country,
      },
      product_details: [{
        description: 'Card Enrollment',
        unit_price: '0.00',
        quantity: 1,
      }],
    }],
  }

  const r = await apiReq('POST', '/v1/sessions', payload)
  if (r.status !== 201) return { success: false, error: r.body?.error?.message || 'Failed to create card enrollment session' }
  return { success: true, data: r.body }
}
