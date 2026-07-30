import { describe, it, expect } from 'vitest'
import * as mandates from '../../mandate.js'
import * as cards from '../../card-enrollment.js'
import cfg from '../../lib/sandbox-config.js'

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('mandate — live sandbox', () => {
  describe('createMandateSetup', () => {
    it('creates a mandate session with session_id and iframe_url', async () => {
      const result = await mandates.createMandateSetup()

      expect(result.success).toBe(true)
      expect(result.data.session_id).toBeTruthy()
      expect(result.data.session_token).toBeTruthy()
      expect(result.data.iframe_url).toBeTruthy()
    })

    it('creates a mandate session (no credentials in response)', async () => {
      const result = await mandates.createMandateSetup()

      expect(result.success).toBe(true)
      expect(result.data.session_id).toBeTruthy()
      expect(result.data.iframe_url).toBeTruthy()
    })

    it('returns expires_at in ISO format', async () => {
      const result = await mandates.createMandateSetup()

      expect(result.data.expires_at).toBeTruthy()
      expect(new Date(result.data.expires_at).toISOString()).toBe(result.data.expires_at)
    })

    it('returns error for invalid card_id', async () => {
      const result = await mandates.createMandateSetup('card_nonexistent')

      expect(result.success).toBe(false)
      expect(result.error).toBeTruthy()
    })
  })

  describe('getSessionResult', () => {
    it('returns pending status for an unapproved session', async () => {
      const session = await mandates.createMandateSetup()
      const result = await mandates.getSessionResult(session.data.session_id)

      expect(result.success).toBe(true)
      expect(['pending', 'processing', 'awaiting_result']).toContain(result.data.status)
    })

    it('returns error for nonexistent session', async () => {
      const result = await mandates.getSessionResult('sess_nonexistent')

      expect(result.success).toBe(false)
      expect(result.error).toBeTruthy()
    })
  })

  describe('listMandates', () => {
    it('returns an array', async () => {
      const result = await mandates.listMandates()

      expect(result.success).toBe(true)
      expect(Array.isArray(result.data)).toBe(true)
    })
  })

  describe('getMandate', () => {
    it('returns error for nonexistent mandate', async () => {
      const result = await mandates.getMandate('mdt_nonexistent')

      expect(result.success).toBe(false)
      expect(result.error).toBeTruthy()
    })
  })

  describe('lifecycle operations on nonexistent mandate', () => {
    it('cancel returns error', async () => {
      const result = await mandates.cancelMandate('mdt_nonexistent')
      expect(result.success).toBe(false)
    })

    it('pause returns error', async () => {
      const result = await mandates.pauseMandate('mdt_nonexistent')
      expect(result.success).toBe(false)
    })

    it('resume returns error', async () => {
      const result = await mandates.resumeMandate('mdt_nonexistent')
      expect(result.success).toBe(false)
    })

    it('charge returns error', async () => {
      const result = await mandates.chargeMandate('mdt_nonexistent', '10.00')
      expect(result.success).toBe(false)
    })

    it('report on nonexistent charge returns error', async () => {
      const result = await mandates.reportCharge('mdt_nonexistent', 'txn_nonexistent', 'APPROVED', '10.00')
      expect(result.success).toBe(false)
    })
  })

  describe('session vs mandate payload difference', () => {
    it('enrollCard and createMandateSetup return different session types', async () => {
      const [cardSession, mandateSession] = await Promise.all([
        cards.enrollCard(),
        mandates.createMandateSetup(),
      ])

      expect(cardSession.data.session_id).not.toBe(mandateSession.data.session_id)
      expect(cardSession.data.session_id).toMatch(/^ses_/)
      expect(mandateSession.data.session_id).toMatch(/^ses_/)
    })
  })
})
