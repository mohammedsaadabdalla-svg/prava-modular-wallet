import { apiReq } from './index.js'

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
