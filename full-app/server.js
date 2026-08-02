import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

import cfg from './config.js'
import db from './db.js'
import * as prava from './prava-api.js'
import * as ucp from './ucp.js'
import { buildSystemPrompt, THINKING_LEVELS } from './gif.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HTML_PATH = path.resolve(__dirname, 'index.html')
const SKILL_PATH = path.resolve(__dirname, 'skill.md')

// Resolve the prava CLI binary. Order: env var → npm global → local lib/prava-wrap → PATH.
function resolveCliPath() {
  if (process.env.PRAVA_CLI_PATH) return process.env.PRAVA_CLI_PATH
  const candidates = []
  if (process.platform === 'win32') {
    candidates.push(path.join(process.env.APPDATA || '', 'npm', 'prava.cmd'))
    candidates.push(path.join(process.env.ProgramFiles || '', 'nodejs', 'prava.cmd'))
  } else {
    candidates.push(path.join(process.env.HOME || '', '.npm-global', 'bin', 'prava'))
    candidates.push('/usr/local/bin/prava', '/usr/bin/prava')
  }
  candidates.push(path.resolve(__dirname, '../lib/prava-wrap'))
  for (const c of candidates) { if (fs.existsSync(c)) return c }
  return 'prava' // fall back to PATH lookup
}
const CLI_PATH = resolveCliPath()

// ─────────────────────────────────────────────────────────────
// GIF AGENT — TOOL DEFINITIONS
// ─────────────────────────────────────────────────────────────

const TOOLS = [
  { type: 'function', function: {
    name: 'search_products',
    description: 'Search the Shopify Global Catalog (UCP) for products. Supports price range (USD), country filter, and natural-language query.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Product search query' },
        priceMin: { type: 'number', description: 'Minimum price in USD (optional)' },
        priceMax: { type: 'number', description: 'Maximum price in USD (optional)' },
        shipsTo: { type: 'string', description: 'ISO country code to ship to, e.g. "US", "SG", "CA" (default US)' },
        limit: { type: 'number', description: 'Max results, 1-50 (default 10)' },
      },
      required: ['query'],
    },
  }},
  { type: 'function', function: {
    name: 'get_product',
    description: 'Get full product details including variants, options, ratings, availability, and seller info by product ID from search_products.',
    parameters: {
      type: 'object',
      properties: {
        product_id: { type: 'string', description: 'The gid:// product ID from search results' },
        shipsTo: { type: 'string', description: 'ISO country code (default US)' },
      },
      required: ['product_id'],
    },
  }},
  { type: 'function', function: {
    name: 'get_user_profile',
    description: "Read the user's stored personal profile (internal passive): age, country, budget, devices, dietary identity, voltage standard, etc.",
    parameters: { type: 'object', properties: { user_id: { type: 'string' } } },
  }},
  { type: 'function', function: {
    name: 'update_user_profile',
    description: 'Update or create the user profile. Only update fields the user EXPLICITLY confirms as permanent facts.',
    parameters: {
      type: 'object',
      properties: {
        user_id: { type: 'string' }, age: { type: 'number' }, country: { type: 'string' },
        region: { type: 'string' }, climate_zone: { type: 'string' }, voltage_standard: { type: 'string' },
        plug_type: { type: 'string' }, gender: { type: 'string' }, status_tier: { type: 'string' },
        salary_annual: { type: 'number' }, owned_devices: { type: 'array' },
        dietary_identity: { type: 'string' }, health_conditions: { type: 'array' },
      },
    },
  }},
  { type: 'function', function: {
    name: 'list_data_sources',
    description: 'List the external passive dataset source registry.',
    parameters: { type: 'object', properties: {} },
  }},
  { type: 'function', function: {
    name: 'add_data_source',
    description: 'Add a new external data source to the registry (pointer + metadata, never the dataset itself).',
    parameters: {
      type: 'object',
      properties: {
        source_id: { type: 'string' }, name: { type: 'string' }, domain: { type: 'string' },
        jurisdiction: { type: 'string' }, endpoint_url: { type: 'string' }, api_type: { type: 'string' },
        authority_tier: { type: 'string' }, attribute_tags: { type: 'array' },
      },
      required: ['source_id', 'name', 'domain'],
    },
  }},
  { type: 'function', function: {
    name: 'webfetch',
    description: 'Fetch a URL and return its text content to verify claims from primary sources.',
    parameters: { type: 'object', properties: { url: { type: 'string' }, max_chars: { type: 'number' } }, required: ['url'] },
  }},
  { type: 'function', function: {
    name: 'search_web',
    description: 'Search the web to DISCOVER authoritative data sources for a topic.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
  }},
  { type: 'function', function: {
    name: 'record_decision',
    description: 'Persist a final decision with reasoning and a review trigger (Layer 6).',
    parameters: {
      type: 'object',
      properties: {
        subject: { type: 'string' }, purpose: { type: 'string' }, chosen_option: { type: 'string' },
        reasoning: { type: 'string' }, price_paid: { type: 'number' }, currency: { type: 'string' },
        review_trigger: { type: 'string' },
      },
      required: ['subject', 'chosen_option'],
    },
  }},
  { type: 'function', function: {
    name: 'list_decisions',
    description: 'List recent persisted decisions.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  }},
  { type: 'function', function: {
    name: 'save_session_note',
    description: 'Save a working-memory note for the current session (shortlist, open questions, comparison matrix).',
    parameters: { type: 'object', properties: { session_id: { type: 'string' }, note_type: { type: 'string' }, content: { type: 'string' } }, required: ['session_id', 'note_type', 'content'] },
  }},
  { type: 'function', function: {
    name: 'get_session_notes',
    description: 'Read working-memory notes for the current session.',
    parameters: { type: 'object', properties: { session_id: { type: 'string' } }, required: ['session_id'] },
  }},
  { type: 'function', function: {
    name: 'start_purchase_approval',
    description: "When the user has explicitly chosen a product and total, create a Prava payment session and return an approval URL so the user can approve the buy (passkey/OTP).",
    parameters: {
      type: 'object',
      properties: {
        product_title: { type: 'string' }, amount: { type: 'string', description: 'Total as decimal string, e.g. "49.99"' },
        currency: { type: 'string', default: 'USD' }, card_id: { type: 'string', description: 'Enrolled card id (optional, else user picks in approval surface)' },
        mandate_id: { type: 'string', description: 'Use a mandate charge instead of a fresh payment session (optional)' },
        reference: { type: 'string', description: 'Idempotency key for a mandate charge — same mandate_id + reference returns the original charge. Use a stable order/invoice id.' },
      },
      required: ['product_title', 'amount'],
    },
  }},
  {
    type: 'function',
    function: {
      name: 'get_payment_result',
      description: "Poll a payment session to check if the user approved. Once status is 'awaiting_result' or 'completed', credentials (token + dynamic_cvv) are available. Pass the session_id from start_purchase_approval.",
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'The session_id returned by start_purchase_approval' },
        },
        required: ['session_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'report_session_status',
      description: "Report the outcome of a one-time payment session (settlement). Always call AFTER attempting the merchant checkout. Report DECLINED if the token was used but checkout failed. Requires the txn_ref_id from get_payment_result.",
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'The payment session_id' },
          txn_ref_id: { type: 'string', description: 'The txn_ref_id from get_payment_result line item' },
          txn_status: { type: 'string', enum: ['APPROVED', 'DECLINED'], default: 'APPROVED' },
          amount_paid: { type: 'string', description: 'Actual amount paid, if different from quoted' },
        },
        required: ['session_id', 'txn_ref_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'report_mandate_charge',
      description: "Report the settlement outcome of a mandate charge (from start_purchase_approval with mandate_id). Pass the transactionId and the EXACT amount that was charged — do not omit it, as it settles the mandate balance.",
      parameters: {
        type: 'object',
        properties: {
          mandate_id: { type: 'string', description: 'The mandate id' },
          transaction_id: { type: 'string', description: 'The transactionId returned by the mandate charge' },
          txn_status: { type: 'string', enum: ['APPROVED', 'DECLINED'], default: 'APPROVED' },
          amount: { type: 'string', description: 'The EXACT amount charged (required — settles the mandate balance)' },
        },
        required: ['mandate_id', 'transaction_id', 'amount'],
      },
    },
  },
]

// ─────────────────────────────────────────────────────────────
// GIF AGENT — TOOL HANDLERS
// ─────────────────────────────────────────────────────────────

async function handleWebfetch(args) {
  const url = args.url
  if (!url) return JSON.stringify({ error: 'url required' })
  const maxChars = args.max_chars || 8000
  try {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) return JSON.stringify({ error: 'Only http/https URLs allowed' })
    const body = await new Promise((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http
      const req = mod.request(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CommerceAgent/1.0)', 'Accept': 'text/html,application/json,text/plain,*/*' } }, (res) => {
        let data = ''
        res.on('data', (c) => { data += c; if (data.length > 200000) req.destroy() })
        res.on('end', () => resolve(data))
      })
      req.on('error', (e) => reject(e))
      req.setTimeout(20000, () => { req.destroy(new Error('timeout')) })
      req.end()
    })
    let text = body
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text.length > maxChars) text = text.slice(0, maxChars) + '\n...[truncated]'
    return JSON.stringify({ url, status: 'ok', text })
  } catch (e) {
    return JSON.stringify({ url, status: 'error', error: e.message })
  }
}

async function handleSearchWeb(args) {
  const query = args.query
  const limit = args.limit || 5
  try {
    const u = new URL('https://html.duckduckgo.com/html/')
    u.searchParams.set('q', query)
    const body = await new Promise((resolve, reject) => {
      const req = https.request(u, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36', 'Accept': 'text/html' } }, (res) => {
        let data = ''
        res.on('data', (c) => data += c)
        res.on('end', () => resolve(data))
      })
      req.on('error', (e) => reject(e))
      req.setTimeout(20000, () => { req.destroy(new Error('timeout')) })
      req.end()
    })
    const results = []
    const linkRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g
    const snipRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g
    let m
    while ((m = linkRe.exec(body)) && results.length < limit) {
      const title = m[2].replace(/<[^>]+>/g, '').trim()
      let url = m[1]
      try { const du = new URL(url); if (du.hostname === 'duckduckgo.com' && du.searchParams.has('uddg')) url = du.searchParams.get('uddg') } catch {}
      results.push({ title, url })
    }
    const snippets = []
    while ((m = snipRe.exec(body)) && snippets.length < limit) snippets.push(m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim())
    results.forEach((r, i) => { if (snippets[i]) r.snippet = snippets[i] })
    if (!results.length) return JSON.stringify({ query, results: [], note: 'No parseable results (DuckDuckGo may have rate-limited). Try a different query.' })
    return JSON.stringify({ query, results })
  } catch (e) {
    return JSON.stringify({ query, error: e.message })
  }
}

async function handleStartPurchase(args) {
  if (args.mandate_id) {
    const ref = args.reference || 'gif_' + Date.now()
    const r = await prava.chargeMandate(args.mandate_id, args.amount, ref)
    if (!r.success) return JSON.stringify({ error: r.error })
    db.recordOrder({
      order_id: r.data.orderId || null,
      session_id: null,
      transaction_id: r.data.transactionId || null,
      mandate_id: args.mandate_id,
      user_id: args.user_id || 'demo_user',
      type: 'mandate_charge',
      amount: args.amount || null,
      currency: args.currency || 'USD',
      status: r.data.status || 'awaiting_result',
      description: args.product_title || 'Mandate charge',
      merchant: cfg.merchant.name,
      source: 'agent',
    })
    return JSON.stringify({
      mode: 'mandate_charge',
      mandateId: r.data.mandateId,
      transactionId: r.data.transactionId,
      orderId: r.data.orderId || null,
      status: r.data.status,
      amount: args.amount || null,
      credentials: r.data.credentials || null,
      reference: ref,
      deduplicated: !!r.data.deduplicated,
      note: 'Report settlement via report_mandate_charge (pass the charged amount) after checkout.',
    })
  }
  const r = await prava.createSession({
    intent: 'checkout',
    integrationType: 'full_checkout',
    totalAmount: args.amount,
    currency: args.currency || 'USD',
    cardId: args.card_id || null,
    product: [{ description: args.product_title, unit_price: args.amount, quantity: 1 }],
    externalOrderRef: 'gif_' + Date.now(),
  })
  if (!r.success) return JSON.stringify({ error: r.error })
  const s = r.data
  const approvalUrl = new URL(s.iframe_url)
  approvalUrl.searchParams.set('session_token', s.session_token)
  db.recordOrder({
    order_id: s.order_id || null,
    session_id: s.session_id,
    user_id: args.user_id || 'demo_user',
    type: 'checkout',
    amount: args.amount || null,
    currency: args.currency || 'USD',
    status: 'pending',
    description: args.product_title || 'Purchase',
    merchant: cfg.merchant.name,
    source: 'agent',
  })
  return JSON.stringify({
    mode: 'payment_session',
    session_id: s.session_id,
    order_id: s.order_id || null,
    approval_url: approvalUrl.toString(),
    authorize_only: !!s.authorizeOnly,
    note: 'User must open approval_url and approve (passkey/OTP). Then poll payment status.',
  })
}

async function callTool(name, args) {
  const userId = args.user_id || 'demo_user'
  switch (name) {
    case 'search_products': {
      const r = await ucp.searchProducts(args.query, { priceMin: args.priceMin, priceMax: args.priceMax, shipsTo: args.shipsTo || 'US', limit: args.limit || 10 })
      if (!r.success) return JSON.stringify({ error: r.error })
      return JSON.stringify({ results: r.data.results.map(p => ({ id: p.id, title: p.title, price: p.price_range, rating: p.rating, seller: p.variants?.[0]?.seller, image: p.media?.[0]?.url || null, available: p.variants?.[0]?.available })), has_more: r.data.has_more, total: r.data.total_count })
    }
    case 'get_product': {
      const r = await ucp.getProduct(args.product_id, { shipsTo: args.shipsTo || 'US' })
      if (!r.success) return JSON.stringify({ error: r.error })
      return JSON.stringify(r.data)
    }
    case 'get_user_profile': return JSON.stringify(db.getProfile(userId))
    case 'update_user_profile': { const { user_id, ...fields } = args; return JSON.stringify(db.upsertProfile(userId, fields)) }
    case 'list_data_sources': return JSON.stringify(db.listSources())
    case 'add_data_source': return JSON.stringify(db.addSource({ ...args, last_verified: new Date().toISOString().slice(0, 10) }))
    case 'webfetch': return await handleWebfetch(args)
    case 'search_web': return await handleSearchWeb(args)
    case 'record_decision': return JSON.stringify(db.recordDecision({ decision_id: 'dec_' + randomUUID().slice(0, 8), user_id: userId, subject: args.subject, purpose: args.purpose || null, chosen_option: args.chosen_option, reasoning: args.reasoning || null, price_paid: args.price_paid ?? null, currency: args.currency || 'USD', decision_date: new Date().toISOString(), review_trigger: args.review_trigger || null, review_date: null }))
    case 'list_decisions': return JSON.stringify(db.listDecisions(args.limit || 10))
    case 'save_session_note': return JSON.stringify(db.addNote({ note_id: 'note_' + randomUUID().slice(0, 8), session_id: args.session_id, note_type: args.note_type, content: args.content, created_at: new Date().toISOString() }))
    case 'get_session_notes': return JSON.stringify(db.listNotes(args.session_id))
    case 'start_purchase_approval': return await handleStartPurchase(args)
    case 'get_payment_result': {
      if (!args.session_id) return JSON.stringify({ error: 'session_id required' })
      const r = await prava.getPaymentResult(args.session_id)
      if (!r.success) return JSON.stringify({ error: r.error })
      // surface credentials + txn_ref_id for reporting
      const txn = r.data.transactions?.[0]?.line_items?.[0]
      db.updateOrderBySession(args.session_id, {
        orderId: r.data.order_id || null,
        transactionId: r.data.transactions?.[0]?.txn_id || null,
        txnRefId: txn?.txn_ref_id || null,
        status: r.data.status || 'awaiting_result',
      })
      return JSON.stringify({
        session_id: args.session_id,
        order_id: r.data.order_id || null,
        status: r.data.status,
        token: txn?.token || null,
        dynamic_cvv: txn?.dynamic_cvv || null,
        expiry_month: txn?.expiry_month || null,
        expiry_year: txn?.expiry_year || null,
        txn_ref_id: txn?.txn_ref_id || null,
        error: txn?.error || null,
      })
    }
    case 'report_session_status': {
      if (!args.session_id || !args.txn_ref_id) return JSON.stringify({ error: 'session_id and txn_ref_id required' })
      const r = await prava.reportSessionStatus(args.session_id, {
        txnRefId: args.txn_ref_id,
        txnStatus: args.txn_status || 'APPROVED',
        amountPaid: args.amount_paid || null,
      })
      if (!r.success) return JSON.stringify({ error: r.error })
      db.updateOrderBySession(args.session_id, { status: args.txn_status || 'APPROVED' })
      return JSON.stringify(r.data)
    }
    case 'report_mandate_charge': {
      if (!args.mandate_id || !args.transaction_id || !args.amount) return JSON.stringify({ error: 'mandate_id, transaction_id, and amount required' })
      const r = await prava.reportCharge(args.mandate_id, args.transaction_id, args.txn_status || 'APPROVED', args.amount)
      if (!r.success) return JSON.stringify({ error: r.error })
      db.updateOrderByTxn(args.transaction_id, { status: args.txn_status || 'APPROVED' })
      return JSON.stringify(r.data)
    }
    default: return JSON.stringify({ error: 'Unknown tool: ' + name })
  }
}

// ─────────────────────────────────────────────────────────────
// GIF AGENT — MODEL CLIENT (streaming, tool-call aware)
// ─────────────────────────────────────────────────────────────

function generateId() { return 'msg_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) }

function sse(res, event, data) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }

function callModel(messages, res) {
  const body = {
    model: cfg.agentModel,
    messages,
    max_tokens: 8192,
    stream: true,
    thinking: { type: 'disabled' },
    tools: TOOLS,
  }
  const url = new URL(cfg.opencodeApiUrl)
  const options = {
    method: 'POST',
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.opencodeApiKey },
  }
  return new Promise((resolve) => {
    const req = https.request(options, (incoming) => {
      let buffer = ''
      let fullText = ''
      const toolCallBuffer = {}
      const toolCallOrder = []
      incoming.on('data', (chunk) => {
        buffer += chunk.toString()
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed === 'data: [DONE]') continue
          if (!trimmed.startsWith('data: ')) continue
          try {
            const parsed = JSON.parse(trimmed.slice(6))
            const delta = parsed.choices?.[0]?.delta
            if (!delta) continue
            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0
                if (!toolCallBuffer[idx]) { toolCallBuffer[idx] = { name: tc.function?.name || '', arguments: '' }; toolCallOrder.push(idx) }
                if (tc.function?.name) toolCallBuffer[idx].name = tc.function.name
                if (tc.function?.arguments) toolCallBuffer[idx].arguments += tc.function.arguments
              }
              continue
            }
            const content = delta.content || ''
            if (content) {
              fullText += content
              sse(res, 'agent.message', { id: 'msg_streaming', type: 'assistant', content, streaming: true })
            }
          } catch {}
        }
      })
      incoming.on('end', async () => {
        const pendingTools = toolCallOrder.filter(i => toolCallBuffer[i].name)
        if (pendingTools.length) {
          const toolResults = []
          for (const idx of pendingTools) {
            const tc = toolCallBuffer[idx]
            let parsedArgs = {}
            try { parsedArgs = JSON.parse(tc.arguments || '{}') } catch {}
            sse(res, 'agent.tool', { name: tc.name, args: parsedArgs })
            let result
            try { result = await callTool(tc.name, parsedArgs) } catch (err) { result = JSON.stringify({ error: 'Tool crashed: ' + err.message }) }
            toolResults.push({ role: 'tool', tool_call_id: 'call_' + idx, content: result })
            sse(res, 'agent.tool_result', { name: tc.name, result: JSON.parse(result || '{}') })
          }
          const assistantToolCalls = pendingTools.map(idx => ({ id: 'call_' + idx, type: 'function', function: { name: toolCallBuffer[idx].name, arguments: toolCallBuffer[idx].arguments } }))
          messages.push({ role: 'assistant', content: fullText || null, tool_calls: assistantToolCalls })
          messages.push(...toolResults)
          await callModel(messages, res)
        } else if (fullText) {
          sse(res, 'agent.message', { id: generateId(), type: 'assistant', content: fullText, streaming: false })
        }
        resolve(fullText)
      })
    })
    req.on('error', (err) => { sse(res, 'agent.error', { code: 'API_ERROR', message: err.message }); resolve('') })
    req.write(JSON.stringify(body))
    req.end()
  })
}

// ─────────────────────────────────────────────────────────────
// AGENT REGISTRATION (Prava CLI) — graceful when binary missing
// ─────────────────────────────────────────────────────────────

function sh(cmd) {
  try {
    const out = execSync(cmd, { timeout: 60000, encoding: 'utf-8', shell: true })
    return { success: true, data: out.trim() }
  } catch (err) {
    const msg = err.stderr?.trim() || err.message
    const out = err.stdout?.toString?.()?.trim()
    return { success: false, error: msg, data: out || '' }
  }
}

function cliAvailable() {
  return fs.existsSync(CLI_PATH)
}

function agentStatus() {
  if (!cliAvailable()) return { success: false, error: 'Prava CLI not found at ' + CLI_PATH + '. Install with: npm install -g @prava-sdk/cli, then set PRAVA_CLI_PATH.' }
  const r = sh(`"${CLI_PATH}" status 2>&1`)
  // No agent configured / pending / expired → the CLI exits 2 but that's a valid state to report.
  const text = r.success ? r.data : (r.data || r.error || '')
  const nameMatch = text.match(/Agent:\s+(.+)/)
  const statusMatch = text.match(/Status:\s+(\w+)/)
  const idMatch = text.match(/\((\S+)\)/)
  return { success: true, data: { name: nameMatch ? nameMatch[1].trim() : null, status: statusMatch ? statusMatch[1] : null, agentId: idMatch ? idMatch[1] : null, raw: text } }
}

function linkAgent(name, platform) {
  if (!cliAvailable()) return { success: false, error: 'Prava CLI not found at ' + CLI_PATH + '. Install with: npm install -g @prava-sdk/cli, then set PRAVA_CLI_PATH.' }
  const r = sh(`"${CLI_PATH}" setup --name "${name}" --platform ${platform || 'custom'} 2>&1`)
  const text = r.success ? r.data : (r.data || r.error || '')
  const linkMatch = text.match(/https:\/\/pay\.prava\.space\/link-agent\?lid=(\S+)/)
  const lid = linkMatch ? linkMatch[1] : null
  return { success: true, data: { url: linkMatch ? linkMatch[0] : null, linkId: lid, raw: text } }
}

function pollLink() {
  if (!cliAvailable()) return { success: false, error: 'Prava CLI not found at ' + CLI_PATH + '. Install with: npm install -g @prava-sdk/cli, then set PRAVA_CLI_PATH.' }
  const r = sh(`"${CLI_PATH}" setup poll 2>&1`)
  const text = r.success ? r.data : (r.data || r.error || '')
  const agentMatch = text.match(/Agent ID: (\S+)/)
  return { success: true, data: { agentId: agentMatch ? agentMatch[1] : null, raw: text } }
}

function unlinkAgent() {
  const homedir = require('node:os').homedir()
  const agentPath = path.join(homedir, '.prava', 'agent.json')
  try {
    if (fs.existsSync(agentPath)) { fs.unlinkSync(agentPath); return { success: true, data: { message: 'Agent unlinked.' } } }
    return { success: true, data: { message: 'No agent config found.' } }
  } catch (err) { return { success: false, error: err.message } }
}

// ─────────────────────────────────────────────────────────────
// HTTP SERVER
// ─────────────────────────────────────────────────────────────

function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => data += c)
    req.on('end', () => { try { resolve(JSON.parse(data)) } catch { resolve({}) } })
  })
}

function ok(res, data) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
function fail(res, status, msg) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: msg })) }

async function handleChat(req, res) {
  const body = await readBody(req)
  const userMessage = body.message
  const history = body.history || []
  const sessionId = body.session_id || 'session_' + randomUUID().slice(0, 8)
  const level = body.thinking_level || 'medium-cautious'
  if (!userMessage) { res.writeHead(400); res.end(JSON.stringify({ error: 'Message required' })); return }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  })

  let skillText = ''
  try { skillText = fs.readFileSync(SKILL_PATH, 'utf-8') } catch {}

  const messages = [
    { role: 'system', content: buildSystemPrompt(level) },
    { role: 'system', content: 'Agent skill reference (GIF framework):\n' + skillText.slice(0, 4000) },
    { role: 'system', content: 'Current session_id: ' + sessionId + '. Pass this to save_session_note / get_session_notes.' },
    ...history.map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: userMessage },
  ]

  sse(res, 'agent.state', { id: generateId(), state: 'loading', message: 'Investigating...' })
  await callModel(messages, res)
  sse(res, 'agent.state', { id: generateId(), state: 'done', message: 'Complete' })
  res.end()
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  const pathname = url.pathname
  const method = req.method

  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (method === 'OPTIONS') { res.writeHead(204); res.end(); return }

  if (pathname === '/' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(fs.readFileSync(HTML_PATH, 'utf-8'))
    return
  }

  // ── Wallet: cards ──
  if (pathname === '/api/cards' && method === 'GET') {
    const r = await prava.listCards(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/cards/enroll' && method === 'POST') {
    const r = await prava.createSession({
      intent: 'checkout',
      integrationType: 'embedding',
      totalAmount: '0.00',
      merchant: { name: 'wallet', url: cfg.merchant.url, country_code_iso2: cfg.merchant.country },
      product: [{ description: 'Card Enrollment', unit_price: '0.00', quantity: 1 }],
    })
    if (r.success) {
      db.recordOrder({
        order_id: r.data.order_id || null,
        session_id: r.data.session_id,
        user_id: cfg.customerId,
        type: 'card_enroll',
        amount: '0.00',
        currency: 'USD',
        status: 'pending',
        description: 'Card Enrollment',
        merchant: 'wallet',
        source: 'rest',
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/cards/delete' && method === 'POST') {
    const b = await readBody(req); const r = await prava.deleteCard(b.card_id, b.reason || 'OTHER'); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Wallet: mandates ──
  if (pathname === '/api/mandates' && method === 'GET') {
    const r = await prava.listMandates(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/mandate/create' && method === 'POST') {
    const b = await readBody(req)
    const mandate = {
      intent: 'mandate_setup',
      recurring_frequency: b.recurring_frequency || 'monthly',
      merchant_scope: b.merchant_scope || 'listed',
      max_charges: b.max_charges ?? cfg.mandateMaxCharges,
    }
    if (b.valid_until) mandate.valid_until = b.valid_until
    const r = await prava.createSession({
      intent: 'mandate_setup',
      integrationType: 'full_checkout',
      totalAmount: b.amount || cfg.mandateAmount,
      currency: b.currency || 'USD',
      cardId: b.card_id || null,
      vaultRefId: b.vault_ref_id || null,
      userPhone: b.user_phone || null,
      userCountry: b.user_country_code_iso2 || null,
      externalOrderRef: b.external_order_ref || null,
      description: b.description || null,
      callbackUrl: b.callback_url || null,
      mandate,
      merchant: {
        name: cfg.merchant.name,
        url: cfg.merchant.url,
        country_code_iso2: cfg.merchant.country,
        ...(b.merchant_category_code ? { category_code: b.merchant_category_code } : {}),
        ...(b.merchant_category ? { category: b.merchant_category } : {}),
      },
      product: b.product || [{ description: b.description || 'Order', unit_price: b.amount || cfg.mandateAmount, quantity: b.quantity || 1, ...(b.product_id ? { product_id: b.product_id } : {}) }],
      effectiveUntilMinutes: b.effective_until_minutes || null,
    })
    if (r.success) {
      db.recordOrder({
        order_id: r.data.order_id || null,
        session_id: r.data.session_id,
        user_id: cfg.customerId,
        type: 'mandate_setup',
        amount: b.amount || cfg.mandateAmount,
        currency: b.currency || 'USD',
        status: 'pending',
        description: b.description || `Mandate setup (${b.recurring_frequency || 'monthly'})`,
        merchant: cfg.merchant.name,
        source: 'rest',
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const mandateMatch = pathname.match(/^\/api\/mandate\/([^/]+)$/)
  if (mandateMatch && method === 'GET') {
    const r = await prava.getMandate(mandateMatch[1]); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const chargeMatch = pathname.match(/^\/api\/mandate\/([^/]+)\/charge$/)
  if (chargeMatch && method === 'POST') {
    const b = await readBody(req)
    const r = await prava.chargeMandate(chargeMatch[1], b.amount, b.reference)
    if (r.success) {
      db.recordOrder({
        order_id: r.data.orderId || null,
        session_id: null,
        transaction_id: r.data.transactionId || null,
        mandate_id: chargeMatch[1],
        user_id: cfg.customerId,
        type: 'mandate_charge',
        amount: b.amount,
        currency: b.currency || 'USD',
        status: r.data.status || 'awaiting_result',
        description: b.description || 'Mandate charge',
        merchant: cfg.merchant.name,
        source: 'rest',
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const reportMatch = pathname.match(/^\/api\/mandate\/([^/]+)\/charges\/([^/]+)\/report$/)
  if (reportMatch && method === 'POST') {
    const b = await readBody(req)
    const r = await prava.reportCharge(reportMatch[1], reportMatch[2], b.status, b.amount, {
      txnType: b.txn_type || 'PURCHASE',
      authorizationCode: b.authorization_code || 'SANDBOX_OK',
      responseCode: b.response_code || '00',
    })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const lifecycleMatch = pathname.match(/^\/api\/mandate\/([^/]+)\/(pause|resume|cancel)$/)
  if (lifecycleMatch && method === 'POST') {
    const r = await prava.mandateLifecycle(lifecycleMatch[2], lifecycleMatch[1]); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Buy / approve a purchase ──
  if (pathname === '/api/buy/session' && method === 'POST') {
    const b = await readBody(req)
    const r = await prava.createSession({
      intent: 'checkout',
      integrationType: 'full_checkout',
      totalAmount: b.amount,
      currency: b.currency || 'USD',
      cardId: b.card_id || null,
      userPhone: b.user_phone || null,
      userCountry: b.user_country_code_iso2 || null,
      externalOrderRef: b.external_order_ref || null,
      description: b.description || null,
      callbackUrl: b.callback_url || null,
      product: [{ description: b.product_title || 'Purchase', unit_price: b.amount, quantity: b.quantity || 1, ...(b.product_id ? { product_id: b.product_id } : {}) }],
      effectiveUntilMinutes: b.effective_until_minutes || null,
    })
    if (r.success) {
      db.recordOrder({
        order_id: r.data.order_id || null,
        session_id: r.data.session_id,
        user_id: cfg.customerId,
        type: 'checkout',
        amount: b.amount,
        currency: b.currency || 'USD',
        status: 'pending',
        description: b.product_title || b.description || 'Purchase',
        merchant: cfg.merchant.name,
        source: 'rest',
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const sessionResultMatch = pathname.match(/^\/api\/session\/([^/]+)\/result$/)
  if (sessionResultMatch && method === 'GET') {
    const r = await prava.getPaymentResult(sessionResultMatch[1])
    if (r.success) {
      const txn = r.data.transactions?.[0]?.line_items?.[0]
      db.updateOrderBySession(sessionResultMatch[1], {
        orderId: r.data.order_id || null,
        transactionId: r.data.transactions?.[0]?.txn_id || null,
        txnRefId: txn?.txn_ref_id || null,
        status: r.data.status || 'awaiting_result',
      })
    }
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const revokeMatch = pathname.match(/^\/api\/session\/([^/]+)\/revoke$/)
  if (revokeMatch && method === 'POST') {
    const r = await prava.revokeSession(revokeMatch[1]); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  const sessionReportMatch = pathname.match(/^\/api\/session\/([^/]+)\/report$/)
  if (sessionReportMatch && method === 'POST') {
    const b = await readBody(req)
    const r = await prava.reportSessionStatus(sessionReportMatch[1], {
      txnRefId: b.txn_ref_id,
      txnStatus: b.txn_status || 'APPROVED',
      txnType: b.txn_type || 'PURCHASE',
      authorizationCode: b.authorization_code || 'SANDBOX_OK',
      responseCode: b.response_code || '00',
      amountPaid: b.amount_paid || null,
      productStatuses: b.product_statuses || null,
    })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── Order ledger ──
  if (pathname === '/api/orders' && method === 'GET') {
    return ok(res, db.listOrders(Number(url.searchParams.get('limit') || 100)))
  }

  // ── Agent registration (Prava CLI) ──
  if (pathname === '/api/agent/status' && method === 'GET') {
    const r = agentStatus(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/agent/link' && method === 'POST') {
    const b = await readBody(req); const r = linkAgent(b.name || 'wallet-agent', b.platform || 'custom'); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/agent/poll' && method === 'POST') {
    const r = pollLink(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/agent/unlink' && method === 'POST') {
    const r = unlinkAgent(); return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── UCP product search (direct Shopify) ──
  if (pathname === '/api/ucp/search' && method === 'GET') {
    const q = url.searchParams.get('q'); if (!q) return fail(res, 400, 'Missing query parameter q')
    const shipsTo = url.searchParams.get('shipsTo') || 'US'
    const priceMin = url.searchParams.get('priceMin') ? Number(url.searchParams.get('priceMin')) : undefined
    const priceMax = url.searchParams.get('priceMax') ? Number(url.searchParams.get('priceMax')) : undefined
    const r = await ucp.searchProducts(q, { limit: Number(url.searchParams.get('limit') || 10), shipsTo, priceMin, priceMax })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }
  if (pathname === '/api/ucp/product' && method === 'GET') {
    const pid = url.searchParams.get('pid'); if (!pid) return fail(res, 400, 'Missing pid')
    const r = await ucp.getProduct(pid, { shipsTo: url.searchParams.get('shipsTo') || 'US' })
    return r.success ? ok(res, r.data) : fail(res, 500, r.error)
  }

  // ── GIF agent chat ──
  if (pathname === '/api/chat' && method === 'POST') { return handleChat(req, res) }

  if (pathname === '/api/models' && method === 'GET') {
    return ok(res, { model: cfg.agentModel, provider: 'OpenCode Go', tools: TOOLS.map(t => t.function.name), thinking_levels: Object.fromEntries(Object.entries(THINKING_LEVELS).map(([k, v]) => [k, { label: v.label, config: v.config }])) })
  }

  fail(res, 404, 'Not found')
}

http.createServer(handle).listen(cfg.port, () => {
  console.log(`Prava Full App running at http://localhost:${cfg.port}`)
  console.log(`  cards / mandates / buy-approval / payment-status / agent / UCP / GIF-chat`)
  console.log(`  agent model: ${cfg.agentModel}`)
  const cliState = cliAvailable() ? 'present' : 'MISSING — install with: npm install -g @prava-sdk/cli'
  console.log(`  prava CLI (agent registration): ${CLI_PATH} (${cliState})`)
})
