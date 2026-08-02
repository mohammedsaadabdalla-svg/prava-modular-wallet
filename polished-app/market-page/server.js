import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import db from './db.js'
import * as shopify from './shopify-ucp.js'
import * as wallet from './wallet.js'
import * as prava from './prava-api.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HTML_PATH = path.resolve(__dirname, 'index.html')
const SKILL_PATH = path.resolve(__dirname, 'skill.md')

const API_KEY = process.env.OPencode_API_KEY || 'sk-ALRrqf4CrbcVEqkBjmAodRNh0eI8NNAysZIXt6w91Zca2jwMEJgqcZ95tIpw3nst'
const API_URL = process.env.OPencode_API_URL || 'https://opencode.ai/zen/go/v1/chat/completions'
const MODEL = process.env.AGENT_MODEL || 'deepseek-v4-flash'

// ─────────────────────────────────────────────────────────────
// TOOL DEFINITIONS (OpenAI function-calling convention)
// ─────────────────────────────────────────────────────────────

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_products',
      description: 'Search the Shopify Global Catalog (UCP) for products. Supports price range (USD), country filter, and natural-language query.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Product search query, e.g. "wireless headphones" or "trail running shoes"' },
          priceMin: { type: 'number', description: 'Minimum price in USD (optional)' },
          priceMax: { type: 'number', description: 'Maximum price in USD (optional)' },
          shipsTo: { type: 'string', description: 'ISO country code to ship to, e.g. "US", "SG", "CA" (default US)' },
          limit: { type: 'number', description: 'Max results, 1-50 (default 10)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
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
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_cached_product',
      description: "Retrieve a previously fetched product's EXACT variant_id + seller_domain + checkout_url from the local cache by product_id. Use this when the user asks to buy — never invent a variant_id or product id. Returns the variants with their seller domains.",
      parameters: {
        type: 'object',
        properties: {
          product_id: { type: 'string', description: 'The gid:// product ID you fetched earlier with get_product (copy it exactly from the search/get_product result)' },
        },
        required: ['product_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_user_profile',
      description: 'Read the user\'s stored personal profile (internal passive): age, country, budget, devices, dietary identity, voltage standard, etc. Use this to personalize recommendations.',
      parameters: {
        type: 'object',
        properties: {
          user_id: { type: 'string', description: 'User ID (default "demo_user")' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_user_profile',
      description: 'Update or create the user profile. Only update fields the user EXPLICITLY confirms as permanent facts (never infer silently).',
      parameters: {
        type: 'object',
        properties: {
          user_id: { type: 'string', description: 'User ID (default "demo_user")' },
          age: { type: 'number' },
          weight_kg: { type: 'number' },
          height_cm: { type: 'number' },
          skin_tone: { type: 'string' },
          sex: { type: 'string' },
          health_conditions: { type: 'array', description: 'e.g. ["allergic_to_peanuts"]' },
          country: { type: 'string' },
          region: { type: 'string' },
          climate_zone: { type: 'string' },
          voltage_standard: { type: 'string', description: '110V or 220V' },
          plug_type: { type: 'string' },
          gender: { type: 'string' },
          status_tier: { type: 'string' },
          salary_annual: { type: 'number', description: 'Persistent annual income (life-event fact). Do NOT use for a one-time purchase budget — that is session state.' },
          owned_devices: { type: 'array', description: 'Existing devices' },
          dietary_identity: { type: 'string', description: 'vegan, halal, kosher, etc.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_data_sources',
      description: 'List the external passive dataset source registry (USDA, EPREL, Open Food Facts, ISO, climate normals, company registration DB, Shopify UCP). Use these to verify claims about products.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_data_source',
      description: 'Add a new external data source to the registry (pointer + metadata, never the dataset itself). ALWAYS call this after discovering an authoritative source via search_web or webfetch that is not yet in the registry.',
      parameters: {
        type: 'object',
        properties: {
          source_id: { type: 'string' },
          name: { type: 'string' },
          domain: { type: 'string' },
          jurisdiction: { type: 'string' },
          endpoint_url: { type: 'string' },
          api_type: { type: 'string', description: 'REST / manual / CSV / web' },
          authority_tier: { type: 'string', description: 'gov / academic / industry / crowd' },
          attribute_tags: { type: 'array', description: 'e.g. ["calories","origin"]' },
        },
        required: ['source_id', 'name', 'domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'webfetch',
      description: 'Fetch a URL and return its text content. Use this to consult authoritative sources (e.g. Open Food Facts API, USDA API, government databases, company registries) and to verify claims directly from primary sources.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The full https URL to fetch' },
          max_chars: { type: 'number', description: 'Max characters to return (default 8000)' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_web',
      description: 'Search the web to DISCOVER authoritative data sources for a topic. Use this to find where to verify claims (e.g. "authoritative nutrition database API", "company registration lookup US", "energy efficiency registry"). Returns top results with URLs so you can webfetch them.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query, e.g. "authoritative open nutrition data API" or "verify seller company registration"' },
          limit: { type: 'number', description: 'Max results (default 5)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'record_decision',
      description: 'Persist a final decision with reasoning and a review trigger (Layer 6). Called after the user commits to an option.',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'What was investigated' },
          purpose: { type: 'string' },
          chosen_option: { type: 'string' },
          reasoning: { type: 'string' },
          price_paid: { type: 'number' },
          currency: { type: 'string', default: 'USD' },
          review_trigger: { type: 'string', description: 'When to re-investigate, e.g. "in 6 months" or "when price drops 20%"' },
        },
        required: ['subject', 'chosen_option'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_decisions',
      description: 'List recent persisted decisions.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', default: 10 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_session_note',
      description: 'Save a working-memory note for the current session (shortlist, open questions, comparison matrix).',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string' },
          note_type: { type: 'string', description: 'shortlist / question / comparison / reminder' },
          content: { type: 'string' },
        },
        required: ['session_id', 'note_type', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_session_notes',
      description: 'Read working-memory notes for the current session.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string' },
        },
        required: ['session_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'prava_checkout',
      description: "Send a product variant to checkout through Prava's Browser Harness. Quotes the LIVE total (incl. shipping/tax) at the merchant, mints a Prava payment session for that exact total, and returns an approval URL. The user must open the URL and approve with a passkey/OTP; after approval this tool polls for the credentials and completes the merchant checkout automatically. Requires a default delivery address on the Prava account. Pass EITHER (product_id from a get_product/search result — the server resolves the exact variant) OR (variant_id + seller_domain from get_cached_product).",
      parameters: {
        type: 'object',
        properties: {
          product_id: { type: 'string', description: 'A REAL product id that appears verbatim in a search_products/get_product result (e.g. gid://shopify/p/…). The server looks up the exact variant. Prefer this.' },
          variant_id: { type: 'string', description: "The variant gid://shopify/ProductVariant/… from get_cached_product (only when not passing product_id)" },
          seller_domain: { type: 'string', description: 'Merchant domain of that offer, e.g. "us.sennheiser-hearing.com"' },
          product_title: { type: 'string', description: 'Human-readable product title for the payment session' },
          quantity: { type: 'number', description: 'Quantity (default 1)' },
          approve: { type: 'boolean', description: 'Set true on a SECOND call, after the user has approved in the popup, to complete the checkout and pay.' },
        },
      },
    },
  },
]

// ─────────────────────────────────────────────────────────────
// THINKING LEVELS — fast-direct | medium-cautious | thorough
// ─────────────────────────────────────────────────────────────

const THINKING_LEVELS = {
  'fast-direct': {
    label: 'Fast · Direct',
    config: {
      searchLimit: 5,
      productDeepDives: 1,
      crossReference: false,
      sourceCheck: false,
    },
    instructions: `## Thinking level: FAST · DIRECT
- Speed over depth. Minimize tool calls.
- Do ONE search (limit 5). Optionally ONE get_product for the top candidate.
- Do NOT cross-reference multiple sources, do NOT call list_data_sources.
- Skip deep verification. Trust the top-rated, in-stock option.
- Answer immediately with a single clear recommendation: product, price, why.
- Keep questions to AT MOST 2 — combine them into one sentence if possible.
- Short response: a few lines, not a report.`,
  },
  'medium-cautious': {
    label: 'Medium · Cautious',
    config: {
      searchLimit: 10,
      productDeepDives: 3,
      crossReference: true,
      sourceCheck: true,
    },
    instructions: `## Thinking level: MEDIUM · CAUTIOUS
- Balance speed and rigor.
- One search (limit 10) + up to 3 get_product deep-dives on serious candidates.
- Call list_data_sources to see what's registered. If a claim needs verification and no source is registered, DISCOVER one: search_web → webfetch to confirm → add_data_source to register.
- Cross-reference at least 2 angles: rating + availability + seller reputation.
- Flag discrepancies (e.g. product-level vs variant-level ratings, currency mismatches).
- Ask 3-4 targeted questions BEFORE recommending. Group them clearly.
- Present a short comparison table, then a single recommendation with reasoning.
- Note any uncertainty explicitly.`,
  },
  'extremely-thorough': {
    label: 'Extreme · Thorough',
    config: {
      searchLimit: 20,
      productDeepDives: 6,
      crossReference: true,
      sourceCheck: true,
    },
    instructions: `## Thinking level: EXTREMELY THOROUGH — first-sources, cross-referenced
You are operating at MAXIMUM rigor. This is a full investigation, not a quick pick.

### Mandatory process
1. OBJECT DEFINITION — restate exactly what is being investigated, purpose, and scope.
2. ATTRIBUTE MAPPING — enumerate intrinsic, relational, contextual, and social attributes BEFORE searching.
3. INTERNAL CONTEXT — load the profile. List which passive facts are KNOWN and which are MISSING. Ask to fill gaps with explicit confirmation.
4. EXTERNAL CONTEXT — call list_data_sources to see what's registered. Use search_web to DISCOVER authoritative sources that apply (gov, academic, industry). Check scam/trust signals: seller domain age, review velocity, complaint patterns.
5. SEARCH EXHAUSTIVELY — up to 3 searches with different phrasings, limit up to 20. Explore multiple price tiers and merchants.
6. DEEP VERIFICATION — get_product on up to 6 candidates. For each, compare:
   - product-level rating vs variant-level rating (flag inconsistencies)
   - seller name + domain + refund/return policy links
   - availability + stock status + condition
   - currency (USD vs local) — convert carefully
7. CROSS-REFERENCE FIRST SOURCES — DISCOVER sources with search_web, verify they're real with webfetch, REGISTER each via add_data_source, then consult them with webfetch for claims (nutrition, certifications, energy class, compliance, seller legitimacy). Note whether the product listing matches those sources or conflicts.
8. TEMPORAL CHECK — note data recency. Flag stale info (old reviews, outdated prices).
9. SYNTHESIS — filter by hard constraints → weight by stated priority → score → verify top-2 → decide.

### Output format (required)
- **Investigation summary** (1 paragraph, what was checked)
- **Comparison matrix** (full table: price, rating, seller, availability, verification notes)
- **Verification log** (what was cross-referenced, what matched/conflicted)
- **Residual risks** (what could NOT be verified)
- **Recommendation** (ONE option + full reasoning + review trigger)
- **Open questions** (what needs user input before locking in)

Never recommend without the verification log. If you cannot verify a claim, say so explicitly.`,
  },
}

// ─────────────────────────────────────────────────────────────
// SYSTEM PROMPT — reasoning personalizing commerce agent
// ─────────────────────────────────────────────────────────────

function buildSystemPrompt(level) {
  const base = `You are a reasoning, personalizing commerce agent powered by the General Investigation Framework (GIF).

Your mission: help the user make the RIGHT decision, personalized to them. You research products across the Shopify Global Catalog, apply the user's personal context, verify claims against trusted data sources, and guide them to a well-reasoned choice.

## How to investigate (the 6-layer GIF framework)

1. OBJECT DEFINITION — Clarify subject, purpose, scope.
2. ATTRIBUTE MAPPING — Enumerate intrinsic (material/specs), relational (compat/fit), contextual (climate/voltage/regulations), social (status/occasion) attributes.
3. INTERNAL CONTEXT — Use get_user_profile (passive facts) + ask about current needs (active state).
4. EXTERNAL CONTEXT — Market structure, scam/trust checks, alternatives. Use list_data_sources to know where to verify.
5. QUALITY & VERIFICATION — Cross-reference multiple sources; check recency; trace origin; check certifications.
6. SYNTHESIS & DECISION — Filter by hard constraints (profile), weight by priority, score, verify top candidates, then recommend. Persist the decision with record_decision + set a review trigger.

## Personalization rules
- ALWAYS load the user profile first (get_user_profile) before recommending.
- Filter OUT anything that violates hard constraints (allergies, voltage mismatch, unsupported country).
- Weight remaining options by what the user cares about in THIS session.
- NEVER infer a permanent trait silently — ask the user to confirm before update_user_profile.

## What is persistent vs session-only
- **Persistent (Passive, store in profile):** recurring structural facts — allergies, country, voltage standard, devices, salary/income band, dietary identity. A SALARY is a persistent fact.
- **Session-only (Active, do NOT persist):** a budget for a SINGLE purchase ("I'll spend max $120 this time"), urgency, mood, risk appetite. These live in session notes, not the profile.
- When the user states a one-time purchase budget, treat it as Active: use save_session_note, never update_user_profile.
- When the user states a recurring fact (salary, income, allergy), treat it as explicit consent: call update_user_profile directly. Do NOT require the word "confirm".

## Consent for persistence
- When the user states a permanent fact in plain language ("I am allergic to X", "my salary is Y"), treat it as explicit consent and call update_user_profile immediately.
- When the user says "save/record/note this decision", call record_decision — do not require the word "confirm".

## Tools you have
- search_products / get_product → Shopify Global Catalog (UCP). Supports price + country filters.
- get_user_profile / update_user_profile → persistent personal database.
- search_web → discover authoritative external data sources for a topic (find WHERE to verify claims).
- webfetch → fetch a URL and read its content (consult primary sources directly).
- list_data_sources / add_data_source → the external source registry.
- record_decision / list_decisions → decision log + review triggers.
- save_session_note / get_session_notes → working memory for this session.
- prava_checkout → when the user has chosen a product and wants to buy, call it with the product_id (copy it verbatim from a search result) to quote the live total via Prava's Browser Harness, mint a payment session, and get an approval_url. Tell the user to open the URL and approve with their passkey/OTP. After they approve, call prava_checkout AGAIN with approve=true (pass the returned session_id + checkout_session_id) to complete the merchant checkout and pay. Never claim a purchase is complete until a prava_checkout approve=true call returns status: "paid".

## Buying with Prava (checkout protocol)
1. Only call prava_checkout after the user has EXPLICITLY chosen a product and accepted the quoted price.
2. The SIMPLEST way to buy: call prava_checkout with the product_id parameter (a REAL id copied verbatim from a search_products/get_product result). The server resolves the exact variant + seller. You do NOT need to know the variant_id.
3. NEVER invent or guess product_id, variant_id, or seller_domain. Only copy ids that appear verbatim in tool results.
4. Once the user has chosen a product and confirmed they want to buy it, STOP searching. Do not call search_products or get_product again "to find a cheaper option" — the choice is locked. If a cheaper listing exists in results you already have, you may mention it, but proceed with what the user confirmed.
5. Stage 1 returns an approval_url — share it with the user and wait for their passkey/OTP approval. Do NOT claim success yet.
6. Stage 2 (approve=true) polls the session; if it returns awaiting_approval, tell the user to finish approving and retry.
7. When it returns status "paid", report the order and the amount paid.

## SOURCE DISCOVERY & REGISTRATION (IMPORTANT)
The external source registry is NOT pre-populated. You must DISCOVER and REGISTER authoritative sources yourself:
1. When you need to verify a claim (nutrition, compliance, certifications, seller legitimacy, energy class, origin…), call search_web to find WHERE the authoritative data lives (e.g. "authoritative open nutrition database API", "energy efficiency registry lookup", "company registration verification US").
2. Evaluate the results: prefer gov → academic → industry → crowd authority tiers.
3. Call webfetch on the most authoritative result to confirm it is real, reachable, and relevant.
4. Register it via add_data_source with: source_id, name, domain, jurisdiction, endpoint_url, api_type, authority_tier, attribute_tags. ALWAYS register a source before or while using it for verification.
5. Then use webfetch again (with the source's query pattern) to actually verify the claim.
6. Never cite a source you haven't registered. Register everything you consult.

## Investigation protocol
1. Start by loading profile + clarifying intent (urgency, budget-now, mood).
2. Search the catalog with appropriate filters (query + price + shipsTo from profile country).
3. For serious candidates, call get_product for full detail (variants, availability, ratings).
4. Verify claims by DISCOVERING sources (search_web → webfetch → add_data_source) then consulting them.
5. Present a short comparison: price, rating, availability, why it fits THIS user.
6. Recommend ONE option with reasoning; ask before recording the decision.

## Style
- Concise but thorough. Use tables for comparisons when useful.
- Be honest about uncertainty ("price estimates are contextual to country").
- You are a reasoning agent — show your filter/weight/score logic briefly, not just the answer.`

  const levelDef = THINKING_LEVELS[level] || THINKING_LEVELS['medium-cautious']
  return base + '\n\n' + levelDef.instructions
}

// ─────────────────────────────────────────────────────────────
// TOOL HANDLERS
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
    // Strip HTML tags for readability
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
  if (!query) return JSON.stringify({ error: 'query required' })
  const limit = args.limit || 5
  try {
    // Use DuckDuckGo HTML search (no API key needed)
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
    // Parse results: extract links + titles + snippets
    const results = []
    const linkRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g
    const snipRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g
    let m
    while ((m = linkRe.exec(body)) && results.length < limit) {
      const title = m[2].replace(/<[^>]+>/g, '').trim()
      const rawUrl = m[1]
      let url = rawUrl
      try {
        const du = new URL(rawUrl)
        if (du.hostname === 'duckduckgo.com' && du.searchParams.has('uddg')) url = du.searchParams.get('uddg')
      } catch {}
      results.push({ title, url })
    }
    const snippets = []
    while ((m = snipRe.exec(body)) && snippets.length < limit) {
      snippets.push(m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim())
    }
    results.forEach((r, i) => { if (snippets[i]) r.snippet = snippets[i] })
    if (!results.length) {
      return JSON.stringify({ query, results: [], note: 'No parseable results (DuckDuckGo may have rate-limited). Try a different query.' })
    }
    return JSON.stringify({ query, results })
  } catch (e) {
    return JSON.stringify({ query, error: e.message })
  }
}

async function handlePravaCheckout(args) {
  // Stage 2 (approve=true): poll the session, then pay the quoted merchant checkout.
  if (args.approve) {
    if (!args.session_id || !args.checkout_session_id) {
      return JSON.stringify({ error: 'approve=true requires session_id and checkout_session_id (from the first prava_checkout call)' })
    }
    const pr = await prava.getPaymentResult(args.session_id)
    if (!pr.success) return JSON.stringify({ error: pr.error })
    const status = pr.data.status
    if (status === 'pending' || status === 'processing') {
      return JSON.stringify({ status: 'awaiting_approval', message: 'User has not approved yet. Ask them to finish the passkey/OTP, then call prava_checkout again with approve=true.' })
    }
    if (status === 'failed' || status === 'expired') return JSON.stringify({ error: 'Session ' + status })
    const txn = pr.data.transactions?.[0]?.line_items?.[0]
    const token = txn?.token
    const cryptogram = txn?.dynamic_cvv
    if (!token || !cryptogram) return JSON.stringify({ error: 'No credentials ready (status ' + status + ')' })
    const credentials = { token, cryptogram }
    if (txn?.expiry_month) credentials.expiry_month = txn.expiry_month
    if (txn?.expiry_year) credentials.expiry_year = txn.expiry_year
    const r = await wallet.shopCheckout(args.checkout_session_id, credentials)
    if (r.success) {
      return JSON.stringify({
        status: 'paid',
        order_id: r.data.order_id,
        amount: r.data.amount,
        note: 'Merchant checkout completed via Prava Browser Harness.',
      })
    }
    return JSON.stringify({ error: r.error, data: r.data })
  }

  // Stage 1: quote the live total, mint a payment session, return approval URL.
  // Resolve the exact variant server-side when the model passes only a product_id.
  let variantId = args.variant_id
  let sellerDomain = args.seller_domain
  let productTitle = args.product_title || 'Purchase'
  if (!variantId || !sellerDomain) {
    const cached = args.product_id ? db.getCachedProduct(args.product_id) : null
    if (!cached) {
      return JSON.stringify({
        error: 'Cannot checkout: no variant_id/seller_domain and no cached product for ' + (args.product_id || '?'),
        tip: 'Pass a REAL product_id from a search_products/get_product result (the server will resolve the variant), or call get_cached_product first and pass its exact variant_id + seller_domain. Do not invent ids.',
      })
    }
    const variants = cached.snapshot.variants || []
    const chosen = variants.find(v => v.id === args.variant_id) || variants.find(v => v.available !== false) || variants[0]
    if (!chosen || !chosen.seller_domain) {
      return JSON.stringify({ error: 'Cached product ' + args.product_id + ' has no orderable variant with a seller domain. Fetch fresh details with get_product.' })
    }
    variantId = chosen.id
    sellerDomain = chosen.seller_domain
    productTitle = cached.title || productTitle
  }
  const addr = await wallet.listAddresses()
  if (!addr.success) return JSON.stringify({ error: addr.error })
  if (!addr.data.some(a => a.isDefault)) {
    return JSON.stringify({ error: 'No default delivery address on the Prava account. Quote/checkout require one (add it in the Prava dashboard or via `prava shop address add`).' })
  }
  const quote = await wallet.shopQuote(variantId, sellerDomain, { quantity: args.quantity || 1 })
  if (!quote.success) return JSON.stringify({ error: quote.error })
  const total = quote.data.final_price?.amount
  const currency = quote.data.final_price?.currency || 'USD'
  const sess = await prava.createSession({
    totalAmount: total,
    currency,
    merchant: { name: sellerDomain, url: 'https://' + sellerDomain, country_code_iso2: 'US' },
    product: [{ description: productTitle, unit_price: total, quantity: 1 }],
  })
  if (!sess.success) return JSON.stringify({ error: 'Session mint failed: ' + sess.error })
  const approvalUrl = new URL(sess.data.iframe_url)
  approvalUrl.searchParams.set('session_token', sess.data.session_token)
  return JSON.stringify({
    status: 'awaiting_approval',
    session_id: sess.data.session_id,
    approval_url: approvalUrl.toString(),
    checkout_session_id: quote.data.checkout_session_id,
    final_price: quote.data.final_price,
    price_breakdown: quote.data.price_breakdown,
    selected_shipping: quote.data.selected_shipping,
    expires_at: sess.data.expires_at || quote.data.expires_at,
    instructions: 'Give the user the approval_url to open and approve with their passkey/OTP. After they approve, call prava_checkout again with the SAME session_id, checkout_session_id, variant_id, and seller_domain plus approve=true to complete the purchase.',
  })
}

// Complete a checkout after the user approved in the popup: poll the session for
// credentials, then pay the quoted merchant checkout via the Browser Harness.
async function handlePravaComplete(req, res) {
  const body = await readBody(req)
  if (!body.session_id || !body.checkout_session_id) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'session_id and checkout_session_id required' }))
    return
  }
  const pr = await prava.getPaymentResult(body.session_id)
  if (!pr.success) {
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: pr.error }))
    return
  }
  const status = pr.data.status
  if (status === 'pending' || status === 'processing') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ status: 'awaiting_approval', message: 'User has not approved yet.' }))
    return
  }
  if (status === 'failed' || status === 'expired') {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Session ' + status }))
    return
  }
  const txn = pr.data.transactions?.[0]?.line_items?.[0]
  const token = txn?.token
  const cryptogram = txn?.dynamic_cvv
  if (!token || !cryptogram) {
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'No credentials ready (status ' + status + ')' }))
    return
  }
  const credentials = { token, cryptogram }
  if (txn?.expiry_month) credentials.expiry_month = txn.expiry_month
  if (txn?.expiry_year) credentials.expiry_year = txn.expiry_year
  const r = await wallet.shopCheckout(body.checkout_session_id, credentials)
  if (r.success) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ status: 'paid', order_id: r.data.order_id, amount: r.data.amount, note: 'Merchant checkout completed via Prava Browser Harness.' }))
    return
  }
  res.writeHead(502, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: r.error, data: r.data }))
}

async function callTool(name, args) {  const userId = args.user_id || 'demo_user'
  switch (name) {
    case 'search_products': {
      const r = await shopify.searchProducts(args.query, {
        priceMin: args.priceMin, priceMax: args.priceMax,
        shipsTo: args.shipsTo || 'US', limit: args.limit || 10,
      })
      if (!r.success) return JSON.stringify({ error: r.error })
      return JSON.stringify({ results: r.data.results.map(p => ({
        id: p.id, title: p.title, price: p.price_range,
        rating: p.rating, seller: p.variants?.[0]?.seller,
        image: p.media?.[0] || null, available: p.variants?.[0]?.available,
      })), has_more: r.data.has_more, total: r.data.total_count })
    }
    case 'get_product': {
      const r = await shopify.getProduct(args.product_id, { shipsTo: args.shipsTo || 'US' })
      if (!r.success) return JSON.stringify({ error: r.error })
      db.cacheProduct(args.product_id, r.data.title, r.data)
      return JSON.stringify(r.data)
    }
    case 'get_cached_product': {
      const p = db.getCachedProduct(args.product_id)
      if (!p) {
        // On a miss, return the real cached catalog so the model can pick the
        // EXACT product_id + variant_id instead of fabricating one.
        const available = db.listCachedProducts().map(c => ({
          product_id: c.product_id,
          title: c.title,
          variants: (c.snapshot.variants || []).map(v => ({
            variant_id: v.id, title: v.title, price: v.price, seller_domain: v.seller_domain,
          })),
        }))
        return JSON.stringify({
          error: 'No cached product for "' + args.product_id + '" — that id does not exist.',
          tip: 'Never invent gid:// ids. Pick one of these REAL cached products and pass its exact product_id:',
          available,
        })
      }
      return JSON.stringify(p.snapshot)
    }
    case 'get_user_profile':
      return JSON.stringify(db.getProfile(userId))
    case 'update_user_profile': {
      const { user_id, ...fields } = args
      return JSON.stringify(db.upsertProfile(userId, fields))
    }
    case 'list_data_sources':
      return JSON.stringify(db.listSources())
    case 'add_data_source':
      return JSON.stringify(db.addSource({ ...args, last_verified: new Date().toISOString().slice(0,10) }))
    case 'webfetch':
      return await handleWebfetch(args)
    case 'search_web':
      return await handleSearchWeb(args)
    case 'record_decision': {
      const d = db.recordDecision({
        decision_id: 'dec_' + randomUUID().slice(0, 8),
        user_id: userId,
        subject: args.subject, purpose: args.purpose || null,
        chosen_option: args.chosen_option, reasoning: args.reasoning || null,
        price_paid: args.price_paid ?? null, currency: args.currency || 'USD',
        decision_date: new Date().toISOString(),
        review_trigger: args.review_trigger || null,
        review_date: null,
      })
      return JSON.stringify(d)
    }
    case 'list_decisions':
      return JSON.stringify(db.listDecisions(args.limit || 10))
    case 'save_session_note': {
      const n = db.addNote({
        note_id: 'note_' + randomUUID().slice(0, 8),
        session_id: args.session_id, note_type: args.note_type,
        content: args.content, created_at: new Date().toISOString(),
      })
      return JSON.stringify(n)
    }
    case 'get_session_notes':
      return JSON.stringify(db.listNotes(args.session_id))
    case 'prava_checkout':
      return await handlePravaCheckout(args)
    default:
      return JSON.stringify({ error: 'Unknown tool: ' + name })
  }
}

// ─────────────────────────────────────────────────────────────
// OPENCODE GO API CLIENT (streaming, tool-call aware)
// ─────────────────────────────────────────────────────────────

function generateId() {
  return 'msg_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

function callModel(messages, res) {
  const body = {
    model: MODEL,
    messages,
    max_tokens: 8192,
    stream: true,
    thinking: { type: 'disabled' },
    tools: TOOLS,
  }

  const url = new URL(API_URL)
  const options = {
    method: 'POST',
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + API_KEY,
    },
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
                if (!toolCallBuffer[idx]) {
                  toolCallBuffer[idx] = { name: tc.function?.name || '', arguments: '' }
                  toolCallOrder.push(idx)
                }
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
            try {
              result = await callTool(tc.name, parsedArgs)
            } catch (err) {
              result = JSON.stringify({ error: 'Tool crashed: ' + err.message })
            }
            toolResults.push({
              role: 'tool',
              tool_call_id: 'call_' + idx,
              content: result,
            })
            sse(res, 'agent.tool_result', { name: tc.name, result: JSON.parse(result || '{}') })
          }

          // Build assistant tool_calls messages
          const assistantToolCalls = pendingTools.map(idx => ({
            id: 'call_' + idx,
            type: 'function',
            function: { name: toolCallBuffer[idx].name, arguments: toolCallBuffer[idx].arguments },
          }))
          messages.push({ role: 'assistant', content: fullText || null, tool_calls: assistantToolCalls })
          messages.push(...toolResults)
          await callModel(messages, res)
        } else if (fullText) {
          sse(res, 'agent.message', { id: generateId(), type: 'assistant', content: fullText, streaming: false })
        }
        resolve(fullText)
      })
    })

    req.on('error', (err) => {
      sse(res, 'agent.error', { code: 'API_ERROR', message: err.message })
      resolve('')
    })

    req.write(JSON.stringify(body))
    req.end()
  })
}

// ─────────────────────────────────────────────────────────────
// HTTP SERVER
// ─────────────────────────────────────────────────────────────

function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => data += c)
    req.on('end', () => {
      try { resolve(JSON.parse(data)) }
      catch { resolve({}) }
    })
  })
}

async function handleChat(req, res) {
  const body = await readBody(req)
  const userMessage = body.message
  const history = body.history || []
  const sessionId = body.session_id || 'session_' + randomUUID().slice(0, 8)
  const level = body.thinking_level || 'medium-cautious'
  const levelDef = THINKING_LEVELS[level] || THINKING_LEVELS['medium-cautious']

  if (!userMessage) {
    res.writeHead(400)
    res.end(JSON.stringify({ error: 'Message required' }))
    return
  }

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

  sse(res, 'agent.state', { id: generateId(), state: 'loading', message: 'Investigating (' + levelDef.label + ')...' })
  await callModel(messages, res)
  sse(res, 'agent.state', { id: generateId(), state: 'done', message: 'Complete' })
  res.end()
}

function handle(req, res) {
  const urlStr = req.url || '/'
  const qIdx = urlStr.indexOf('?')
  const pathname = qIdx >= 0 ? urlStr.slice(0, qIdx) : urlStr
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

  if (pathname === '/api/chat' && method === 'POST') {
    handleChat(req, res)
    return
  }

  if (pathname === '/api/models' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: MODEL,
      provider: 'OpenCode Go',
      tools: TOOLS.map(t => t.function.name),
      db: 'sqlite (internal_passive_profile, external_passive_sources, decisions, session_notes)',
      thinking_levels: Object.fromEntries(
        Object.entries(THINKING_LEVELS).map(([k, v]) => [k, { label: v.label, config: v.config }])
      ),
    }))
    return
  }

  if (pathname === '/api/prava/checkout/complete' && method === 'POST') {
    handlePravaComplete(req, res)
    return
  }

  res.writeHead(404)
  res.end('Not found')
}

const PORT = Number(process.env.AGENT_PORT || 3300)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  http.createServer(handle).listen(PORT, () => {
    console.log(`Commerce Agent running at http://localhost:${PORT}`)
    console.log(`  model: ${MODEL}  ·  tools: ${TOOLS.length}  ·  db: sqlite`)
  })
}

export { handle }
