import https from 'node:https'
import { execSync } from 'node:child_process'
import cfg from './lib/sandbox-config.js'

const CLI_BIN = new URL('./lib/prava-wrap', import.meta.url).pathname

export function apiReq(method, urlPath, body) {
  return new Promise((resolve) => {
    const url = new URL(urlPath, cfg.apiBase)
    const opts = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: {
        'Authorization': 'Bearer ' + cfg.secretKey,
        'Content-Type': 'application/json',
      },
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
    if (body) req.write(JSON.stringify(body))
    req.end()
  })
}

function sh(cmd) {
  try {
    const out = execSync(cmd, { timeout: 60000, encoding: 'utf-8', shell: true })
    return { success: true, data: out.trim() }
  } catch (err) {
    const msg = err.stderr?.trim() || err.message
    return { success: false, error: msg }
  }
}

export function pravaCli(args) {
  const r = sh(`${CLI_BIN} ${args} --json 2>/dev/null`)
  if (!r.success) return r
  try { return { success: true, data: JSON.parse(r.data) } }
  catch { return { success: false, error: 'Invalid JSON from CLI: ' + r.data.slice(0, 100) } }
}

export function pravaCliRaw(args) {
  return sh(`${CLI_BIN} ${args} 2>/dev/null`)
}

export function ok(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

export function fail(res, status, msg) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: msg }))
}
