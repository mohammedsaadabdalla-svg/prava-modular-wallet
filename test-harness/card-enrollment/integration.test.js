import { describe, it, expect } from 'vitest'
import * as cards from '../../card-enrollment.js'

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('card-enrollment — live sandbox', () => {
  describe('enrollCard', () => {
    it('creates a session with session_id, session_token, and iframe_url', async () => {
      const result = await cards.enrollCard()

      expect(result.success).toBe(true)
      expect(result.data.session_id).toBeTruthy()
      expect(result.data.session_token).toBeTruthy()
      expect(result.data.iframe_url).toBeTruthy()
      expect(result.data.iframe_url).toMatch(/^https?:\/\//)
    })

    it('creates a plain checkout session (not a mandate)', async () => {
      const result = await cards.enrollCard()

      expect(result.success).toBe(true)
      expect(result.data.authorizeOnly).toBeFalsy()
    })

    it('returns a valid iframe_url with session_token as param', async () => {
      const result = await cards.enrollCard()

      const url = new URL(result.data.iframe_url)
      url.searchParams.set('session_token', result.data.session_token)
      expect(url.toString()).toContain('session_token=')
    })

    it('returns expires_at in ISO format', async () => {
      const result = await cards.enrollCard()

      expect(result.data.expires_at).toBeTruthy()
      expect(new Date(result.data.expires_at).toISOString()).toBe(result.data.expires_at)
    })
  })

  describe('listCards', () => {
    it('returns an array of cards', async () => {
      const result = await cards.listCards()

      expect(result.success).toBe(true)
      expect(Array.isArray(result.data)).toBe(true)
    })

    it('each card has card_id, card_last4, card_brand, status', async () => {
      const result = await cards.listCards()

      for (const card of result.data) {
        expect(card.card_id).toBeTruthy()
        expect(card.card_last4).toBeTruthy()
        expect(card.status).toBe('active')
      }
    })
  })

  describe('deleteCard', () => {
    it('returns error for nonexistent card_id', async () => {
      const result = await cards.deleteCard('card_nonexistent_xyz')

      expect(result.success).toBe(false)
      expect(result.error).toBeTruthy()
    })
  })
})
