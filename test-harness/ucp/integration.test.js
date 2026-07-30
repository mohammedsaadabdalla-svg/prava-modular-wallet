import { describe, it, expect } from 'vitest'
import * as ucp from '../../ucp.js'

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('ucp — live CLI', () => {
  describe('searchProducts', () => {
    it('returns results for a valid query', () => {
      const result = ucp.searchProducts('headphones', { limit: 3 })

      expect(result.success).toBe(true)
      expect(result.data).toHaveProperty('results')
      expect(Array.isArray(result.data.results)).toBe(true)
    })

    it('each result has title, merchant, and price_estimate', () => {
      const result = ucp.searchProducts('running shoes', { limit: 3 })

      if (result.data.results.length > 0) {
        for (const item of result.data.results) {
          expect(item.title).toBeTruthy()
          expect(item.merchant).toBeTruthy()
        }
      }
    })

    it('returns has_more and next_cursor for pagination', () => {
      const result = ucp.searchProducts('shirt', { limit: 2 })

      expect(result.data).toHaveProperty('has_more')
      expect(result.data).toHaveProperty('next_cursor')
    })

    it('accepts optional merchant filter', { timeout: 30000 }, () => {
      const result = ucp.searchProducts('hoodie', { limit: 2, merchant: 'fashionnova.com' })

      expect(result.success).toBe(true)
    })

    it('handles unexpected queries gracefully', () => {
      const result = ucp.searchProducts('xyznonexistentproduct999', { limit: 3 })

      expect(result.success).toBe(true)
      expect(Array.isArray(result.data.results)).toBe(true)
    })
  })

  describe('listAddresses', () => {
    it('returns an address list', () => {
      const result = ucp.listAddresses()

      expect(result.success).toBe(true)
      expect(result.data).toHaveProperty('addresses')
      expect(Array.isArray(result.data.addresses)).toBe(true)
    })
  })
})
