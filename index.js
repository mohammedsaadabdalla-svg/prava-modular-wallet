import https from 'node:https'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import cfg from './lib/sandbox-config.js'

// fileURLToPath, not URL.pathname: on Windows the latter yields "/C:/Users/…",
// whose leading slash is not a runnable path. prava-wrap is an ESM script with
// a shebang, so it is launched through this Node binary rather than executed.
const CLI_BIN = fileURLToPath(new URL('./lib/prava-wrap', import.meta.url))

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

// stderr is captured through stdio rather than a `2>/dev/null` redirect, which
// only exists in a POSIX shell and fails outright under cmd.exe.
function runCli(args) {
  const cmd = `"${process.execPath}" "${CLI_BIN}" ${args}`
  try {
    const out = execSync(cmd, { timeout: 60000, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { success: true, data: (out || '').trim() }
  } catch (err) {
    const msg = (err.stderr || '').trim() || err.message
    return { success: false, error: msg }
  }
}

export function pravaCli(args) {
  const r = runCli(`${args} --json`)
  if (!r.success) return r
  try { return { success: true, data: JSON.parse(r.data) } }
  catch { return { success: false, error: 'Invalid JSON from CLI: ' + r.data.slice(0, 100) } }
}

export function pravaCliRaw(args) {
  return runCli(args)
}

export function ok(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

export function fail(res, status, msg) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: msg }))
}
