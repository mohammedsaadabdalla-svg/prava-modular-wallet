import { pravaCli, pravaCliRaw } from './index.js'

export function linkAgent(name, platform) {
  const r = pravaCliRaw(`setup --name "${name}" --platform ${platform}`)
  if (!r.success) return { success: false, error: r.error }

  const linkMatch = r.data.match(/https:\/\/pay\.prava\.space\/link-agent\?lid=(\S+)/)
  const lid = linkMatch ? linkMatch[1] : null

  return {
    success: true,
    data: {
      url: linkMatch ? linkMatch[0] : null,
      linkId: lid,
      raw: r.data,
    },
  }
}

export function pollLink(linkId) {
  const r = pravaCliRaw(`setup poll`)
  if (!r.success) return { success: false, error: r.error }

  const agentMatch = r.data.match(/Agent ID: (\S+)/)
  return {
    success: true,
    data: {
      agentId: agentMatch ? agentMatch[1] : null,
      raw: r.data,
    },
  }
}

export function getStatus() {
  const r = pravaCliRaw('status')
  if (!r.success) return { success: false, error: r.error }

  const nameMatch = r.data.match(/Agent:\s+(.+)/)
  const statusMatch = r.data.match(/Status:\s+(\w+)/)
  const idMatch = r.data.match(/\((\S+)\)/)

  return {
    success: true,
    data: {
      name: nameMatch ? nameMatch[1].trim() : null,
      status: statusMatch ? statusMatch[1] : null,
      agentId: idMatch ? idMatch[1] : null,
      raw: r.data,
    },
  }
}

export function unlink() {
  const fs = require('node:fs')
  const path = require('node:path')
  const homedir = require('node:os').homedir()
  const agentPath = path.join(homedir, '.prava', 'agent.json')

  try {
    if (fs.existsSync(agentPath)) {
      fs.unlinkSync(agentPath)
      return { success: true, data: { message: 'Agent unlinked. Run prava setup to link a new one.' } }
    }
    return { success: true, data: { message: 'No agent config found.' } }
  } catch (err) {
    return { success: false, error: err.message }
  }
}
