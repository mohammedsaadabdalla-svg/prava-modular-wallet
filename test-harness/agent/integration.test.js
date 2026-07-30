import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as agent from '../../agent.js'

function getAgentPath() {
  return path.join(os.homedir(), '.prava', 'agent.json')
}

describe.runIf(process.env.PRAVA_SANDBOX_TESTS)('agent — live CLI', () => {
  describe('getStatus', () => {
    it('returns status object without throwing', () => {
      const result = agent.getStatus()
      expect(result.success).toBe(true)
      expect(result.data).toHaveProperty('name')
      expect(result.data).toHaveProperty('status')
      expect(result.data).toHaveProperty('agentId')
    })
  })

  describe('linkAgent', () => {
    it('generates a link URL or reports already-linked', () => {
      const result = agent.linkAgent('test-agent', 'custom')

      expect(result.success).toBe(true)
      if (result.data.url) {
        expect(result.data.url).toMatch(/pay\.prava\.space/)
        expect(result.data.linkId).toBeTruthy()
      }
    })
  })

  describe('unlink', () => {
    let hadExisting = false
    let existingContent = null

    beforeEach(() => {
      const p = getAgentPath()
      hadExisting = fs.existsSync(p)
      if (hadExisting) {
        existingContent = fs.readFileSync(p, 'utf-8')
      }
    })

    afterEach(() => {
      if (hadExisting && existingContent) {
        fs.mkdirSync(path.dirname(getAgentPath()), { recursive: true })
        fs.writeFileSync(getAgentPath(), existingContent)
      }
    })

    it('removes agent.json', () => {
      const result = agent.unlink()

      expect(result.success).toBe(true)
      expect(fs.existsSync(getAgentPath())).toBe(false)
    })
  })
})
