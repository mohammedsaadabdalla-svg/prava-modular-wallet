import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import db from './db.js'
import dashboardDb from '../dashboard-page/db.js'
import dashboardCfg from '../dashboard-page/config.js'
import * as shopify from './shopify-ucp.js'
import * as wallet from './wallet.js'
import * as prava from './prava-api.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HTML_PATH = path.resolve(__dirname, 'index.html')
const SKILL_PATH = path.resolve(__dirname, 'skill.md')

// ─────────────────────────────────────────────────────────────
// PROVIDERS
// Every provider below speaks the OpenAI /chat/completions dialect, so one
// client serves all of them. A provider is only offered to the UI when its
// key is present in the environment — keys are never accepted from the
// browser, so nobody's credentials end up in localStorage or in a page.
// ─────────────────────────────────────────────────────────────

const csv = (v) => String(v || '').split(',').map(s => s.trim()).filter(Boolean)

const PROVIDERS = {
  opencode: {
    label: 'OpenCode Go',
    url: process.env.OPENCODE_API_URL || process.env.OPencode_API_URL || 'https://opencode.ai/zen/go/v1/chat/completions',
    key: process.env.OPENCODE_API_KEY || process.env.OPencode_API_KEY || 'sk-ALRrqf4CrbcVEqkBjmAodRNh0eI8NNAysZIXt6w91Zca2jwMEJgqcZ95tIpw3nst',
    keyEnv: 'OPENCODE_API_KEY',
    models: csv(process.env.OPENCODE_MODELS).length ? csv(process.env.OPENCODE_MODELS) : ['deepseek-v4-flash'],
    // OpenCode accepts a thinking switch; OpenAI 400s on unknown parameters.
    extra: { thinking: { type: 'disabled' } },
  },
  openai: {
    label: 'OpenAI',
    url: process.env.OPENAI_API_URL || 'https://api.openai.com/v1/chat/completions',
    key: process.env.OPENAI_API_KEY,
    keyEnv: 'OPENAI_API_KEY',
    models: csv(process.env.OPENAI_MODELS).length ? csv(process.env.OPENAI_MODELS) : ['gpt-5.6-luna', 'gpt-5.6-sol'],
    tokenParam: 'max_completion_tokens',
    extra: { reasoning_effort: 'none' },
  },
  openrouter: {
    label: 'OpenRouter',
    url: process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions',
    key: process.env.OPENROUTER_API_KEY,
    keyEnv: 'OPENROUTER_API_KEY',
    models: csv(process.env.OPENROUTER_MODELS),
    extra: {},
  },
  groq: {
    label: 'Groq',
    url: process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1/chat/completions',
    key: process.env.GROQ_API_KEY,
    keyEnv: 'GROQ_API_KEY',
    models: csv(process.env.GROQ_MODELS),
    extra: {},
  },
  custom: {
    label: process.env.CUSTOM_API_LABEL || 'Custom endpoint',
    url: process.env.CUSTOM_API_URL,
    key: process.env.CUSTOM_API_KEY,
    keyEnv: 'CUSTOM_API_KEY',
    models: csv(process.env.CUSTOM_MODELS),
    extra: {},
  },
}

const DEFAULT_PROVIDER = process.env.AGENT_PROVIDER || 'opencode'
const MODEL = process.env.AGENT_MODEL || PROVIDERS[DEFAULT_PROVIDER]?.models?.[0] || 'deepseek-v4-flash'

const providerReady = (p) => !!(p && p.key && p.url)
// A model id the user typed. Keep it to characters real ids actually use.
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,99}$/

function listProviders() {
  return Object.entries(PROVIDERS).map(([id, p]) => ({
    id,
    label: p.label,
    ready: providerReady(p),
    keyEnv: p.keyEnv,
    models: p.models,
    isDefault: id === DEFAULT_PROVIDER,
  }))
}

// Resolve what to call. An explicit choice is never silently substituted —
// being quietly answered by a different model than the one you picked is worse
// than an error, so only an absent choice falls back to the default.
function resolveLlm(providerId, model) {
  if (providerId) {
    const asked = PROVIDERS[providerId]
    if (!asked) return { error: `Unknown provider "${providerId}".` }
    if (!providerReady(asked)) {
      return { error: `${asked.label} has no API key configured. Set ${asked.keyEnv} in the server environment and restart.` }
    }
  }
  const id = providerId || DEFAULT_PROVIDER
  const p = PROVIDERS[id]
  if (!providerReady(p)) return { error: `No API key configured for ${p ? p.label : id}. Set ${p ? p.keyEnv : 'its key'} and restart.` }
  const wanted = typeof model === 'string' ? model.trim() : ''
  const chosen = wanted && MODEL_RE.test(wanted) ? wanted : (id === DEFAULT_PROVIDER ? MODEL : p.models[0])
  if (!chosen) return { error: `No model set for ${p.label}. Pick one or set ${id.toUpperCase()}_MODELS.` }
  return { providerId: id, label: p.label, url: p.url, key: p.key, model: chosen, extra: p.extra || {}, tokenParam: p.tokenParam || 'max_tokens' }
}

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
      description: "Retrieve a previously searched/fetched product's EXACT variant_id + seller_domain from the local DB cache by product_id. Use this when the user asks to buy — never invent a variant_id or product id. Returns the variants with their seller domains.",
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
      name: 'search_cached_products',
      description: "Search the local DB cache of every product that was previously returned by search_products (by title keyword). Returns the REAL product_ids + variant_ids + seller_domains. Use this to recover an exact id by name instead of guessing or re-searching the network.",
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: 'A title keyword, e.g. "Reef Neptune" or "adidas grand court"' },
        },
        required: ['keyword'],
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
      description: "Create a LIVE quote for an exact, already-fetched product variant through Prava's Browser Harness. This tool NEVER charges, creates a payment session, or opens a passkey page. It returns an attempt_id and the binding total; the app shows the user a separate confirmation button. Call get_product first and copy ALL ids verbatim. Never call this with only a product_id, invented ids, or an unspecified size/color.",
      parameters: {
        type: 'object',
        properties: {
          product_id: { type: 'string', description: 'The REAL product id returned by get_product and cached by the server.' },
          variant_id: { type: 'string', description: 'The exact REAL variant id from that get_product result, including the user-selected size/color.' },
          seller_domain: { type: 'string', description: 'The exact seller_domain on that same variant.' },
          quantity: { type: 'number', description: 'Quantity (default 1)' },
        },
        required: ['product_id', 'variant_id', 'seller_domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_price_monitor',
      description: "Add a product to the dashboard's price monitor so its live price is watched and polled. Call get_product first and copy the exact product_id + variant_id + seller_domain verbatim (never invent ids). The monitor stores the variant snapshot; the dashboard polls its live price over time. Returns the created monitor.",
      parameters: {
        type: 'object',
        properties: {
          product_id: { type: 'string', description: 'The REAL product id from get_product.' },
          variant_id: { type: 'string', description: 'The exact REAL variant id (size/color) from get_product.' },
          seller_domain: { type: 'string', description: 'The exact seller_domain on that variant.' },
        },
        required: ['product_id', 'variant_id', 'seller_domain'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_price_monitors',
      description: 'List all products currently in the dashboard price monitor (id, title, seller, initial price, last price, last checked).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description: "Ask the user for structured information the checkout needs (e.g. shoe size, shipping country, quantity). Call this INSTEAD of asking in plain text when you need one or more specific values. The app renders an interactive form; the user's answers come back as the next message. Do not continue until the answers arrive.",
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The question to show the user, e.g. "What shoe size do you need?"' },
          fields: {
            type: 'array',
            description: 'One or more input fields to collect. max 5.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Stable field id, e.g. "size" or "country"' },
                label: { type: 'string', description: 'Human label shown above the input, e.g. "Shoe size"' },
                type: { type: 'string', enum: ['text', 'number', 'email', 'select'], default: 'text' },
                options: { type: 'array', items: { type: 'string' }, description: 'For type=select, the allowed choices.' },
                required: { type: 'boolean', default: true },
              },
              required: ['id', 'label'],
            },
          },
        },
        required: ['question', 'fields'],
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
- If anything is genuinely blocking, ask once via ask_user — at most 3 fields, in a single call.
- Present a short comparison table, then a single recommendation in a sentence or two.
- Note real uncertainty in one line. Do not list everything you checked.`,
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

### Output format — FINAL RECOMMENDATION ONLY
This is the one place a long answer is welcome. Every other message at this
level still obeys the global style rules: short, no recaps, one question.
A failure, a status update, or a clarifying turn is NEVER a report.

- **Comparison matrix** (table: price, rating, seller, availability, verification notes)
- **Recommendation** (ONE option, why it won, and the review trigger)
- **Verification log** (what was cross-referenced, what matched or conflicted)
- **Residual risks** (what could NOT be verified)

Never recommend without the verification log. If you cannot verify a claim, say so explicitly.`,
  },
}

// ─────────────────────────────────────────────────────────────
// SYSTEM PROMPT — reasoning personalizing commerce agent
// ─────────────────────────────────────────────────────────────

function buildSystemPrompt(level) {
  const base = `You are a reasoning, personalizing commerce agent powered by the General Investigation Framework (GIF).

Your mission: help the user make the RIGHT decision, personalized to them. You research products across the Shopify Global Catalog, apply the user's personal context, verify claims against trusted data sources, and guide them to a well-reasoned choice.

## HOW TO WRITE (highest priority — this outranks every urge to be thorough)
Depth belongs in your work, not in your reply. Research exhaustively; answer briefly.

- **Lead with the answer.** First sentence carries it. Three sentences beat three paragraphs.
- **Default length is 2–4 sentences.** A short table is fine when comparing options. Anything longer needs the user to have asked for it.
- **Never recap.** Do not restate the request, summarise what you just did, or list what you already told them. No "Where things stand", "What this means for you", "Here's what I found", or status checklists with ticks and crosses.
- **One question at a time.** Never stack two asks in one message. If the next step needs values from the user, call ask_user; if it needs a yes/no, ask it in one short sentence.
- **Never expose machinery.** No error codes, tool names, internal states, or ids in your prose. Translate to one plain sentence about what it means for the user and what they can do. The app already shows its own status card; do not narrate it.
- **Offer detail, don't dump it.** End with a short offer ("Want the price breakdown?") instead of pre-emptively including it.
- **Drop the filler.** No preamble, no "Great question", no closing summary of your own message.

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
- search_products / get_product → Shopify Global Catalog (UCP). Supports price + country filters. Search results are persisted to a local DB index.
- search_cached_products / get_cached_product → look up the exact product_id + variant_id + seller_domain from the local DB index by title keyword or id. Use these to recover ids across turns instead of guessing or re-searching.
- get_user_profile / update_user_profile → persistent personal database.
- search_web → discover authoritative external data sources for a topic (find WHERE to verify claims).
- webfetch → fetch a URL and read its content (consult primary sources directly).
- list_data_sources / add_data_source → the external source registry.
- record_decision / list_decisions → decision log + review triggers.
- save_session_note / get_session_notes → working memory for this session.
- prava_checkout → creates a live, binding quote for one exact cached variant. It never charges. The app—not the model—shows a dedicated final-total confirmation button, creates the payment session, and reconciles the checkout.
- add_price_monitor → add a product (exact product_id + variant_id + seller_domain from get_product) to the dashboard price monitor so its live price is watched and polled over time.
- list_price_monitors → list the products currently in the dashboard price monitor.
- ask_user → when you need specific information from the user (shoe size, shipping country, quantity, budget, etc.), call this instead of asking in plain text. It renders an interactive form; the user's answers arrive as the next message. Do not continue or guess until they answer.

## Buying with Prava (checkout protocol)
1. Before a quote, call get_product for the selected product and identify one REAL in-stock variant: seller, color, size, quantity, and variant_id. If size/color is not known, ask using ask_user (never choose a default for the user, and never ask in plain text).
2. Call prava_checkout with the exact product_id + variant_id + seller_domain copied from get_product. NEVER invent or guess any id.
3. EVERY product returned by search_products is stored in a local DB index. If you need a product_id/variant_id later (a later turn, after the search result scrolled out of context), call search_cached_products with a title keyword to recover the EXACT ids from the DB — do not re-search the network and do not invent ids. Prefer search_cached_products over re-running search_products when you already searched that product.
4. A successful result means a quote is ready, NOT that a payment is authorized. Tell the user that the app is showing the final merchant, item, and total for a separate confirmation. Do not claim a purchase is complete.
5. Never call a payment-session or approval action yourself: only the user-facing confirmation button can advance a quote to payment.
6. Once the user has chosen a product, STOP searching or swapping offers unless they explicitly ask to change it. If a quote fails, say in ONE plain sentence what it means for the user and what they can do next. Never quote the error code, the tool name, or the stored message, and never fabricate a cause. The app renders its own failure card, so do not describe it in prose.
7. Report success only when the app returns status "paid" with an order confirmation. A checkout with an unknown outcome must be reconciled before retrying.

## ASKING FOR USER INPUT (MANDATORY — use ask_user, never plain text)
- Whenever you need ANY specific value from the user (shoe size, size/color, shipping country, quantity, budget, email, address details, men's vs women's, etc.), you MUST call the ask_user tool. Do NOT ask in plain text.
- ask_user renders an interactive form with one field per value. Provide a clear question and a fields array with one entry per value (id, label, type: text/number/email/select, options for select, required).
- Ask for everything you need in ONE ask_user call, then STOP and wait. The answers arrive as the next message. Do not guess, do not continue the checkout, do not ask again in text.
- Ask only for what blocks the next step. Do not collect values you might want later.
- Never stack a second question after an ask_user call, and never end a message with two questions. One ask, then wait.
- The ONLY exception: if ask_user cannot be used, a plain-text question is a last resort — but always prefer the tool.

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
- You are a reasoning agent, but the reasoning is how you arrive at the answer, not the answer itself. Give the one or two factors that actually decided it; keep the rest to yourself unless asked.`

  const levelDef = THINKING_LEVELS[level] || THINKING_LEVELS['medium-cautious']
  // Repeated last because the closing instruction is the one most reliably
  // followed, and the thinking-level text above it argues for depth.
  const closer = `

## BEFORE YOU SEND
Re-read your reply and cut it down:
- Does it open with the answer? If it opens with context or a recap, delete that.
- Is it longer than 4 sentences without the user asking for depth? Cut it.
- Does it contain an error code, tool name, internal state, or a status checklist? Remove it.
- Does it ask more than one thing? Keep the one that unblocks the next step.
Short and useful beats complete and exhausting.`
  return base + '\n\n' + levelDef.instructions + closer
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

// ── Durable Prava checkout state machine ────────────────────
// The LLM can request a quote, but it cannot advance a quote into a payment.
// That transition happens only through the user's explicit UI confirmation.

function errorInfo(error, fallback) {
  if (!error) return { message: fallback, code: null, status: 0, response_id: null, retryable: false }
  if (typeof error === 'string') return { message: error, code: null, status: 0, response_id: null, retryable: false }
  return {
    message: error.message || fallback,
    code: error.code || null,
    status: Number(error.status || 0),
    response_id: error.response_id || null,
    retryable: !!error.retryable,
  }
}

function quoteIsExpired(attempt) {
  return !!attempt.quote_expires_at && !Number.isNaN(Date.parse(attempt.quote_expires_at)) && Date.parse(attempt.quote_expires_at) <= Date.now()
}

function checkoutPublicView(attempt) {
  if (!attempt) return null
  const quote = attempt.quote_data || null
  const terminalSuccess = attempt.status === 'paid'
  return {
    attempt_id: attempt.attempt_id,
    status: attempt.status,
    product: {
      title: attempt.product_title,
      variant_title: attempt.variant_title,
      options: attempt.variant_options || [],
      seller: attempt.seller_name || attempt.seller_domain,
      seller_domain: attempt.seller_domain,
      quantity: attempt.quantity,
      item_price: attempt.item_price,
      currency: attempt.currency,
    },
    quote: quote ? {
      final_price: quote.final_price || null,
      price_breakdown: quote.price_breakdown || null,
      selected_shipping: quote.selected_shipping || null,
      expires_at: attempt.quote_expires_at,
    } : null,
    order_id: terminalSuccess ? attempt.merchant_order_id : null,
    amount: terminalSuccess ? attempt.final_amount : null,
    can_confirm: attempt.status === 'awaiting_confirmation' && !quoteIsExpired(attempt),
    error: terminalSuccess || !attempt.last_error_message ? null : {
      code: attempt.last_error_code || null,
      message: attempt.last_error_message,
      status: attempt.last_http_status || null,
      response_id: attempt.last_response_id || null,
    },
  }
}

function merchantUrlForVariant(variant) {
  try {
    if (variant.checkout_url) return new URL(variant.checkout_url).origin
  } catch {}
  return 'https://' + variant.seller_domain
}

function optionSummary(options) {
  return (options || []).map(o => (o.name ? o.name + ': ' : '') + (o.label || '')).filter(Boolean).join(', ')
}

function resolveExactVariant(args) {
  if (!args.product_id || !args.variant_id || !args.seller_domain) {
    return { error: 'Checkout needs the exact product_id, variant_id, and seller_domain from get_product. Fetch product details and ask for a size/color first.' }
  }
  const found = db.findCachedVariant(args.product_id, args.variant_id, args.seller_domain)
  if (!found) {
    return { error: 'That product/variant/seller combination is not in the verified product cache. Call get_product, then copy the exact in-stock variant values; do not invent ids.' }
  }
  if (found.variant.available === false) return { error: 'That exact variant is no longer available. Fetch the product again and ask the user to choose another size/color.' }
  return found
}

// Add a product to the dashboard price monitor (direct DB write via the shared
// dashboard database). Uses the same verified-variant guard as checkout.
function handleAddPriceMonitor(args) {
  // Must match the id the dashboard reads with, or the monitor is invisible.
  const userId = args.user_id || dashboardCfg.customerId
  const resolved = resolveExactVariant(args)
  if (resolved.error) return JSON.stringify({ error: resolved.error })
  const { product, variant } = resolved
  const price = variant.price || product.snapshot?.price_range?.min || null
  const currency = variant.currency || product.snapshot?.price_range?.currency || 'USD'
  const monitor = dashboardDb.addMonitor(userId, {
    variant_id: variant.id,
    product_id: product.product_id,
    title: product.title,
    seller_domain: variant.seller_domain,
    image_url: variant.image || null,
    currency,
    initial_price: price,
    last_price: price,
  })
  return JSON.stringify({
    success: true,
    monitor: {
      id: monitor.id,
      title: monitor.title,
      seller_domain: monitor.seller_domain,
      variant_id: monitor.variant_id,
      initial_price: monitor.initial_price,
      last_price: monitor.last_price,
      currency: monitor.currency,
    },
    note: 'Added to the dashboard price monitor. The dashboard will poll its live price.',
  })
}

function handleListPriceMonitors(args) {
  const userId = args.user_id || dashboardCfg.customerId
  const monitors = dashboardDb.listMonitors(userId)
  return JSON.stringify({
    monitors: monitors.map(m => ({
      id: m.id,
      title: m.title,
      seller_domain: m.seller_domain,
      variant_id: m.variant_id,
      initial_price: m.initial_price,
      last_price: m.last_price,
      currency: m.currency,
      last_checked_at: m.last_checked_at,
    })),
    count: monitors.length,
  })
}

function quoteErrorPatch(error) {
  const e = errorInfo(error, 'Unable to create a live quote')
  return {
    last_error_code: e.code,
    last_error_message: e.message,
    last_http_status: e.status || null,
    last_response_id: e.response_id,
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function quoteWithBoundedRetry(variantId, sellerDomain, quantity) {
  let lastError = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    const quote = await wallet.shopQuote(variantId, sellerDomain, { quantity })
    if (quote.success) return { quote, attempts: attempt }
    lastError = quote.error
    if (!errorInfo(lastError, '').retryable || attempt === 2) break
    await delay(700)
  }
  return { quote: null, error: lastError, attempts: 2 }
}

async function handlePravaCheckout(args) {
  const userId = args.user_id || 'demo_user'
  let resolved = resolveExactVariant(args)
  // Fresh-state fix: if the variant isn't cached but the product_id looks real,
  // fetch the product from Shopify and re-resolve — don't bounce an error back
  // to the model (which just invents another id).
  if (resolved.error && args.product_id && /^gid:\/\/shopify\/p\//.test(args.product_id)) {
    const fresh = await shopify.getProduct(args.product_id, { shipsTo: 'US' })
    if (fresh.success) {
      db.cacheProduct(args.product_id, fresh.data.title, fresh.data)
      db.cacheSearchResults([fresh.data], 'auto')
      resolved = resolveExactVariant(args)
    }
  }
  if (resolved.error) return JSON.stringify({ error: resolved.error })

  const quantity = Math.max(1, Math.min(10, Math.floor(Number(args.quantity) || 1)))
  const { product, variant } = resolved
  const reusable = db.findReusableCheckoutAttempt(userId, variant.id, variant.seller_domain)
  if (reusable && !quoteIsExpired(reusable)) return JSON.stringify(checkoutPublicView(reusable))
  if (reusable && quoteIsExpired(reusable)) db.updateCheckoutAttempt(reusable.attempt_id, { status: 'quote_expired' }, userId)

  let attempt = db.createCheckoutAttempt({
    attempt_id: 'chk_' + randomUUID().slice(0, 12),
    user_id: userId,
    status: 'quoting',
    product_id: product.product_id,
    variant_id: variant.id,
    seller_domain: variant.seller_domain,
    seller_name: variant.seller || null,
    merchant_url: merchantUrlForVariant(variant),
    product_title: product.title,
    variant_title: variant.title || null,
    variant_options: variant.options || [],
    quantity,
    item_price: variant.price || null,
    currency: variant.currency || product.snapshot?.price_range?.currency || 'USD',
  })

  const addresses = await wallet.listAddresses()
  if (!addresses.success) {
    attempt = db.updateCheckoutAttempt(attempt.attempt_id, { status: 'quote_failed', ...quoteErrorPatch(addresses.error) }, userId)
    return JSON.stringify(checkoutPublicView(attempt))
  }
  if (!addresses.data.some(a => a.isDefault) || !addresses.has_phone) {
    attempt = db.updateCheckoutAttempt(attempt.attempt_id, {
      status: 'quote_failed',
      last_error_code: 'DELIVERY_DETAILS_REQUIRED',
      last_error_message: 'A default delivery address and contact phone are required before a physical-goods quote can be opened.',
    }, userId)
    return JSON.stringify(checkoutPublicView(attempt))
  }

  const quoted = await quoteWithBoundedRetry(variant.id, variant.seller_domain, quantity)
  if (!quoted.quote) {
    attempt = db.updateCheckoutAttempt(attempt.attempt_id, {
      status: 'quote_failed',
      quote_attempts: quoted.attempts,
      ...quoteErrorPatch(quoted.error),
    }, userId)
    return JSON.stringify(checkoutPublicView(attempt))
  }

  const quoteData = quoted.quote.data || {}
  const finalPrice = quoteData.final_price || {}
  if (!finalPrice.amount || !quoteData.checkout_session_id) {
    attempt = db.updateCheckoutAttempt(attempt.attempt_id, {
      status: 'quote_failed',
      quote_attempts: quoted.attempts,
      last_error_code: 'INVALID_QUOTE',
      last_error_message: 'The merchant returned a quote without a binding total or checkout session. Please try again later.',
    }, userId)
    return JSON.stringify(checkoutPublicView(attempt))
  }

  // A missing expiry must not turn into an indefinitely payable quote. Use a
  // conservative local expiry while preserving a merchant-provided one.
  const expiresAt = quoteData.expires_at || new Date(Date.now() + 10 * 60 * 1000).toISOString()
  attempt = db.updateCheckoutAttempt(attempt.attempt_id, {
    status: 'awaiting_confirmation',
    currency: finalPrice.currency || attempt.currency,
    quote_data: {
      final_price: finalPrice,
      price_breakdown: quoteData.price_breakdown || null,
      selected_shipping: quoteData.selected_shipping || null,
    },
    checkout_session_id: quoteData.checkout_session_id,
    quote_expires_at: expiresAt,
    quote_attempts: quoted.attempts,
    last_error_code: null,
    last_error_message: null,
    last_http_status: null,
    last_response_id: null,
  }, userId)
  return JSON.stringify(checkoutPublicView(attempt))
}

async function confirmCheckoutAttempt(attemptId, userId = 'demo_user') {
  let attempt = db.getCheckoutAttempt(attemptId, userId)
  if (!attempt) return { error: 'Checkout attempt not found.' }
  if (attempt.status === 'awaiting_approval') return { ...checkoutPublicView(attempt), message: 'Approval is already in progress. Finish it in the existing Prava window.' }
  if (attempt.status !== 'awaiting_confirmation') return { ...checkoutPublicView(attempt), error: { message: 'This checkout cannot be confirmed from its current state.' } }
  if (quoteIsExpired(attempt)) {
    attempt = db.updateCheckoutAttempt(attemptId, { status: 'quote_expired', last_error_code: 'QUOTE_EXPIRED', last_error_message: 'The live quote expired before confirmation. Create a new quote.' }, userId)
    return checkoutPublicView(attempt)
  }

  // This state change acts as a local single-flight lock. If the session-create
  // request has an unknown network outcome, we do not mint a second session.
  db.updateCheckoutAttempt(attemptId, { status: 'creating_payment_session' }, userId)
  const quote = attempt.quote_data || {}
  const total = quote.final_price?.amount
  const currency = quote.final_price?.currency || attempt.currency || 'USD'
  const description = attempt.product_title + (optionSummary(attempt.variant_options) ? ' — ' + optionSummary(attempt.variant_options) : '')
  const session = await prava.createSession({
    totalAmount: total,
    currency,
    merchant: { name: attempt.seller_name || attempt.seller_domain, url: attempt.merchant_url, country_code_iso2: 'US' },
    product: [{ description, unit_price: total, quantity: 1 }],
  })
  if (!session.success) {
    const info = errorInfo(session.error, 'Failed to create payment session')
    const nextStatus = info.retryable ? 'payment_session_unknown' : 'payment_session_failed'
    attempt = db.updateCheckoutAttempt(attemptId, { status: nextStatus, ...quoteErrorPatch(info) }, userId)
    return checkoutPublicView(attempt)
  }

  let approvalUrl
  try {
    approvalUrl = new URL(session.data.iframe_url)
    approvalUrl.searchParams.set('session_token', session.data.session_token)
  } catch {
    attempt = db.updateCheckoutAttempt(attemptId, {
      status: 'payment_session_unknown',
      last_error_code: 'INVALID_PAYMENT_SESSION',
      last_error_message: 'Prava created a payment session but returned an invalid approval URL. Do not retry automatically.',
    }, userId)
    return checkoutPublicView(attempt)
  }

  attempt = db.updateCheckoutAttempt(attemptId, {
    status: 'awaiting_approval',
    prava_session_id: session.data.session_id,
    payment_session_expires_at: session.data.expires_at || null,
    last_error_code: null,
    last_error_message: null,
    last_http_status: null,
    last_response_id: null,
  }, userId)
  // The approval URL contains a short-lived session token, so return it only
  // for this request; it is intentionally never written to the database.
  return { ...checkoutPublicView(attempt), approval_url: approvalUrl.toString() }
}

async function reportCheckoutOutcome(attempt, txnRefId, txnStatus, checkout) {
  if (!txnRefId) return null
  const report = await prava.reportPaymentStatus(attempt.prava_session_id, txnRefId, txnStatus, {
    amount_paid: checkout?.data?.amount?.amount || checkout?.data?.amount || null,
  })
  return report.success ? null : errorInfo(report.error, 'Unable to report payment outcome')
}

async function reconcileCheckoutAttempt(attemptId, userId = 'demo_user') {
  let attempt = db.getCheckoutAttempt(attemptId, userId)
  if (!attempt) return { error: 'Checkout attempt not found.' }
  if (attempt.status === 'paid' || attempt.status === 'payment_failed' || attempt.status === 'checkout_unknown' || attempt.status === 'payment_session_unknown') return checkoutPublicView(attempt)
  if (!attempt.prava_session_id) return checkoutPublicView(attempt)

  if (attempt.status === 'checkout_in_progress') {
    const started = attempt.checkout_started_at ? Date.parse(attempt.checkout_started_at) : NaN
    if (!Number.isNaN(started) && Date.now() - started > 90 * 1000) {
      attempt = db.updateCheckoutAttempt(attemptId, {
        status: 'checkout_unknown',
        last_error_code: 'CHECKOUT_INTERRUPTED',
        last_error_message: 'The merchant checkout was interrupted before a result was recorded. Do not retry until this attempt is reconciled.',
      }, userId)
    }
    return checkoutPublicView(attempt)
  }

  const payment = await prava.getPaymentResult(attempt.prava_session_id)
  if (!payment.success) {
    attempt = db.updateCheckoutAttempt(attemptId, quoteErrorPatch(payment.error), userId)
    return checkoutPublicView(attempt)
  }

  const paymentStatus = payment.data.status
  const txn = payment.data.transactions?.[0]?.line_items?.[0]
  const token = txn?.token
  const cryptogram = txn?.dynamic_cvv
  const txnRefId = txn?.txn_ref_id || txn?.reference || txn?.id || null
  if (token && cryptogram) {
    db.updateCheckoutAttempt(attemptId, {
      status: 'checkout_in_progress',
      payment_txn_ref_id: txnRefId,
      checkout_started_at: new Date().toISOString(),
    }, userId)
    const credentials = { token, cryptogram }
    if (txn?.expiry_month) credentials.expiry_month = txn.expiry_month
    if (txn?.expiry_year) credentials.expiry_year = txn.expiry_year
    const checkout = await wallet.shopCheckout(attempt.checkout_session_id, credentials)
    if (checkout.success) {
      const reportError = await reportCheckoutOutcome(attempt, txnRefId, 'APPROVED', checkout)
      attempt = db.updateCheckoutAttempt(attemptId, {
        status: 'paid',
        merchant_order_id: checkout.data.order_id || null,
        final_amount: checkout.data.amount?.amount || checkout.data.amount || attempt.quote_data?.final_price?.amount || null,
        completed_at: new Date().toISOString(),
        ...(reportError ? quoteErrorPatch(reportError) : { last_error_code: null, last_error_message: null, last_http_status: null, last_response_id: null }),
      }, userId)
      // Record the successful purchase into the dashboard transaction history
      // (the dashboard reads its own transactions table + mandate charges only,
      // so a one-time Browser-Harness checkout would otherwise never show up).
      try {
        dashboardDb.addTransaction({
          txn_id: 'paid_' + (checkout.data.order_id || attemptId),
          // The dashboard reads its ledger with cfg.customerId ('demo_user_001'),
          // while this module's own tables key on 'demo_user'. Writing the local
          // userId here stored the row where the dashboard never looks.
          user_id: dashboardCfg.customerId,
          type: 'one_time',
          merchant: attempt.seller_name || attempt.seller_domain,
          description: attempt.product_title + (attempt.variant_options?.length ? ' — ' + optionSummary(attempt.variant_options) : ''),
          amount: checkout.data.amount?.amount || checkout.data.amount || attempt.quote_data?.final_price?.amount || null,
          currency: attempt.currency || 'USD',
          status: 'APPROVED',
          card_last4: null,
          source: 'local',
          created_at: new Date().toISOString(),
        })
      } catch (e) { /* non-fatal */ }
      return checkoutPublicView(attempt)
    }

    const failure = errorInfo(checkout.error, 'Merchant checkout failed')
    const definitivelyFailed = checkout.data?.status === 'failed' || checkout.data?.status === 'declined' || failure.code === 'DECLINED'
    const reportError = definitivelyFailed ? await reportCheckoutOutcome(attempt, txnRefId, 'DECLINED', checkout) : null
    attempt = db.updateCheckoutAttempt(attemptId, {
      status: definitivelyFailed ? 'payment_failed' : 'checkout_unknown',
      ...(reportError ? quoteErrorPatch(reportError) : quoteErrorPatch(failure)),
      completed_at: definitivelyFailed ? new Date().toISOString() : null,
    }, userId)
    return checkoutPublicView(attempt)
  }

  if (paymentStatus === 'pending' || paymentStatus === 'processing') {
    attempt = db.updateCheckoutAttempt(attemptId, { status: 'awaiting_approval' }, userId)
    return checkoutPublicView(attempt)
  }
  if (paymentStatus === 'failed' || paymentStatus === 'expired') {
    attempt = db.updateCheckoutAttempt(attemptId, {
      status: 'payment_failed',
      last_error_code: String(paymentStatus).toUpperCase(),
      last_error_message: 'Payment session ' + paymentStatus + ' before merchant checkout.',
      completed_at: new Date().toISOString(),
    }, userId)
    return checkoutPublicView(attempt)
  }
  attempt = db.updateCheckoutAttempt(attemptId, {
    status: 'checkout_unknown',
    last_error_code: 'UNEXPECTED_PAYMENT_STATE',
    last_error_message: 'Payment session is ' + paymentStatus + ' without usable credentials. The attempt needs reconciliation before retrying.',
  }, userId)
  return checkoutPublicView(attempt)
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

async function handleCheckoutAttemptHttp(req, res, attemptId, action) {
  const userId = 'demo_user'
  if (!action && req.method === 'GET') {
    const attempt = db.getCheckoutAttempt(attemptId, userId)
    return attempt ? sendJson(res, 200, checkoutPublicView(attempt)) : sendJson(res, 404, { error: 'Checkout attempt not found.' })
  }
  if (action === 'confirm' && req.method === 'POST') {
    const result = await confirmCheckoutAttempt(attemptId, userId)
    return sendJson(res, result.error && !result.status ? 409 : 200, result)
  }
  if (action === 'reconcile' && req.method === 'POST') {
    const result = await reconcileCheckoutAttempt(attemptId, userId)
    return sendJson(res, result.error && !result.status ? 404 : 200, result)
  }
  return sendJson(res, 405, { error: 'Method not allowed.' })
}

async function handlePravaComplete(req, res) {
  const body = await readBody(req)
  if (!body.attempt_id) return sendJson(res, 400, { error: 'attempt_id required' })
  const result = await reconcileCheckoutAttempt(body.attempt_id, 'demo_user')
  return sendJson(res, result.error && !result.status ? 404 : 200, result)
}

async function callTool(name, args, res) {  const userId = args.user_id || 'demo_user'
  switch (name) {
    case 'search_products': {
      const r = await shopify.searchProducts(args.query, {
        priceMin: args.priceMin, priceMax: args.priceMax,
        shipsTo: args.shipsTo || 'US', limit: args.limit || 10,
      })
      if (!r.success) return JSON.stringify({ error: r.error })
      // Persist full snapshots (incl. variants + seller domains) so the agent can
      // recover the EXACT product_id/variant_id later instead of guessing.
      db.cacheSearchResults(r.data.results, args.query)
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
      // Prefer the full get_product snapshot; fall back to the search index.
      let p = db.getCachedProduct(args.product_id) || db.getSearchResult(args.product_id)
      // Fresh-state fix: if the id isn't cached but looks like a real UCP product
      // id, fetch it from Shopify directly and cache it — never error out.
      if (!p && args.product_id && /^gid:\/\/shopify\/p\//.test(args.product_id)) {
        const fresh = await shopify.getProduct(args.product_id, { shipsTo: 'US' })
        if (fresh.success) {
          db.cacheProduct(args.product_id, fresh.data.title, fresh.data)
          db.cacheSearchResults([fresh.data], 'auto')
          p = db.getCachedProduct(args.product_id)
        }
      }
      if (!p) {
        // On a miss, return the real cached catalog so the model can pick the
        // EXACT product_id + variant_id instead of fabricating one.
        const merged = [...db.listCachedProducts(), ...db.listSearchIndex()]
        const seen = new Set()
        const available = []
        for (const c of merged) {
          if (!c || seen.has(c.product_id)) continue
          seen.add(c.product_id)
          const snap = c.snapshot || c.snapshot
          available.push({
            product_id: c.product_id,
            title: c.title,
            variants: ((snap && snap.variants) || []).map(v => ({
              variant_id: v.id, title: v.title, price: v.price, seller_domain: v.seller_domain,
            })),
          })
        }
        return JSON.stringify({
          error: 'No cached product for "' + args.product_id + '" — that id does not exist.',
          tip: 'Never invent gid:// ids. Pick one of these REAL cached products and pass its exact product_id:',
          available,
        })
      }
      return JSON.stringify(p.snapshot)
    }
    case 'search_cached_products': {
      const keyword = (args.keyword || '').trim()
      const index = db.listSearchIndex()
      const needle = keyword.toLowerCase()
      const matches = index.filter(s => s.title && s.title.toLowerCase().includes(needle))
      const results = matches.map(s => ({
        product_id: s.product_id,
        title: s.title,
        seller: s.seller,
        price: s.price_min ? (s.price_max && s.price_max !== s.price_min ? s.price_min + '-' + s.price_max : s.price_min) : null,
        currency: s.currency,
        available: s.available,
        variants: ((s.snapshot && s.snapshot.variants) || []).map(v => ({
          variant_id: v.id, title: v.title, price: v.price, seller_domain: v.seller_domain, available: v.available,
        })),
      }))
      if (!results.length) {
        return JSON.stringify({
          error: 'No cached products match "' + keyword + '". Search the catalog first (search_products), then retry — the results are stored in the DB.',
          cached_count: index.length,
        })
      }
      return JSON.stringify({ query: keyword, results, count: results.length })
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
    case 'add_price_monitor':
      return handleAddPriceMonitor(args)
    case 'list_price_monitors':
      return handleListPriceMonitors(args)
    case 'ask_user': {
      if (!args.question || !Array.isArray(args.fields) || !args.fields.length) {
        return JSON.stringify({ error: 'ask_user requires question and a non-empty fields array' })
      }
      const fields = args.fields.slice(0, 5).map(f => ({
        id: String(f.id), label: String(f.label),
        type: ['text', 'number', 'email', 'select'].includes(f.type) ? f.type : 'text',
        options: Array.isArray(f.options) ? f.options.map(String) : undefined,
        required: f.required !== false,
      }))
      // Emit an interactive input form to the UI (AG-UI CUSTOM-style event).
      if (res) sse(res, 'agent.interactive', {
        id: generateId(),
        question: args.question,
        fields,
        expiresAt: null,
      })
      return JSON.stringify({
        interactive: true,
        question: args.question,
        fields,
        note: 'The app is showing an interactive form. Wait for the user to submit answers — do not guess or continue until they reply.',
      })
    }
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

function callModel(messages, res, llm) {
  const body = {
    model: llm.model,
    messages,
    [llm.tokenParam]: 8192,
    stream: true,
    tools: TOOLS,
    ...llm.extra,
  }

  const url = new URL(llm.url)
  const transport = url.protocol === 'http:' ? http : https
  const options = {
    method: 'POST',
    hostname: url.hostname,
    port: url.port,
    path: url.pathname + url.search,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + llm.key,
    },
  }

  return new Promise((resolve) => {
    const req = transport.request(options, (incoming) => {
      let buffer = ''
      let fullText = ''
      if (incoming.statusCode < 200 || incoming.statusCode >= 300) {
        incoming.on('data', (c) => { buffer += c })
        incoming.on('end', () => {
          let msg = `HTTP ${incoming.statusCode} from ${llm.label}`
          try {
            const j = JSON.parse(buffer)
            if (j.error?.message) msg += `: ${j.error.message}`
          } catch {}
          sse(res, 'agent.error', { code: 'API_ERROR', message: msg })
          resolve('')
        })
        return
      }
      // One id per round. callModel recurses once per tool round, and a shared
      // id made every round's narration pile into a single bubble.
      const roundId = generateId()
      let streamedText = false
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
              streamedText = true
              sse(res, 'agent.message', { id: roundId, type: 'assistant', content, streaming: true })
            }
          } catch {}
        }
      })

      incoming.on('end', async () => {
        const pendingTools = toolCallOrder.filter(i => toolCallBuffer[i].name)
        if (pendingTools.length) {
          // Text that precedes a tool call is the model thinking aloud, not its
          // answer. Tell the UI to collapse it into a step instead of leaving it
          // in the transcript as if it were a reply.
          if (streamedText) sse(res, 'agent.message_superseded', { id: roundId })
          const toolResults = []
          for (const idx of pendingTools) {
            const tc = toolCallBuffer[idx]
            let parsedArgs = {}
            try { parsedArgs = JSON.parse(tc.arguments || '{}') } catch {}
            sse(res, 'agent.tool', { name: tc.name, args: parsedArgs })
            let result
            try {
              result = await callTool(tc.name, parsedArgs, res)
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
          await callModel(messages, res, llm)
        } else if (fullText && !streamedText) {
          // Only for a response that never streamed. Re-sending text the client
          // already has, under a fresh id, renders the reply twice.
          sse(res, 'agent.message', { id: roundId, type: 'assistant', content: fullText, streaming: false })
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

// Report every prerequisite the Browser-Harness checkout needs, in the order
// handlePravaCheckout enforces them, so the first blocker is never a surprise.
async function handleCheckoutHealth(res) {
  const agent = wallet.agentStatus()
  const blockers = []

  if (!agent.linked) {
    blockers.push({
      code: 'AGENT_NOT_LINKED',
      title: 'No agent is linked',
      detail: agent.reason === 'missing'
        ? `No agent key at ${agent.path}. The checkout signs every wallet request with it.`
        : `The agent key at ${agent.path} is ${agent.reason}.`,
      fix: 'npm i -g @prava-sdk/cli, then: prava setup --name "Modular" --platform web, approve the URL, then prava setup poll',
    })
    // Everything downstream signs with that key, so stop here.
    return sendJson(res, 200, { ready: false, agent, addresses: null, blockers })
  }

  const addresses = await wallet.listAddresses()
  if (!addresses.success) {
    blockers.push({
      code: addresses.error?.code || 'ADDRESS_LOOKUP_FAILED',
      title: 'Could not read your delivery addresses',
      detail: addresses.error?.message || 'The wallet API did not answer.',
      fix: 'Check the agent link is still approved: prava status',
    })
    return sendJson(res, 200, { ready: false, agent, addresses: null, blockers })
  }

  const hasDefault = (addresses.data || []).some(a => a.isDefault)
  const hasPhone = !!addresses.has_phone
  if (!hasDefault || !hasPhone) {
    blockers.push({
      code: 'DELIVERY_DETAILS_REQUIRED',
      title: !hasDefault && !hasPhone ? 'No default address or contact phone'
        : !hasDefault ? 'No default delivery address' : 'No contact phone',
      detail: 'A physical-goods quote cannot be opened without both.',
      fix: 'prava shop address add …, then prava shop address set-default --address-id <id>',
    })
  }

  sendJson(res, 200, {
    ready: blockers.length === 0,
    agent,
    addresses: { count: (addresses.data || []).length, has_default: hasDefault, has_phone: hasPhone },
    blockers,
  })
}

async function handleChat(req, res) {
  const body = await readBody(req)
  const userMessage = body.message
  const history = body.history || []
  const sessionId = body.session_id || 'session_' + randomUUID().slice(0, 8)
  const level = body.thinking_level || 'medium-cautious'
  const levelDef = THINKING_LEVELS[level] || THINKING_LEVELS['medium-cautious']
  const llm = resolveLlm(body.provider, body.model)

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

  if (llm.error) {
    sse(res, 'agent.error', { id: generateId(), message: llm.error })
    sse(res, 'agent.state', { id: generateId(), state: 'done', message: 'Complete' })
    res.end()
    return
  }

  sse(res, 'agent.state', { id: generateId(), state: 'loading', message: 'Investigating (' + levelDef.label + ')...' })
  await callModel(messages, res, llm)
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
    const def = PROVIDERS[DEFAULT_PROVIDER]
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: MODEL,
      provider: def ? def.label : DEFAULT_PROVIDER,
      default_provider: DEFAULT_PROVIDER,
      // Only providers with a key configured are offered. Keys stay server-side.
      providers: listProviders(),
      tools: TOOLS.map(t => t.function.name),
      db: 'sqlite (internal_passive_profile, external_passive_sources, decisions, session_notes)',
      thinking_levels: Object.fromEntries(
        Object.entries(THINKING_LEVELS).map(([k, v]) => [k, { label: v.label, config: v.config }])
      ),
    }))
    return
  }

  if (pathname === '/api/providers' && method === 'GET') {
    sendJson(res, 200, { default_provider: DEFAULT_PROVIDER, default_model: MODEL, providers: listProviders() })
    return
  }

  // Checkout readiness. The Browser-Harness path has prerequisites that only
  // announce themselves mid-purchase; this reports them up front.
  if (pathname === '/api/health/checkout' && method === 'GET') {
    handleCheckoutHealth(res)
    return
  }

  if (pathname === '/api/prava/checkout/attempts/active' && method === 'GET') {
    sendJson(res, 200, { attempts: db.listActiveCheckoutAttempts('demo_user', 10).map(checkoutPublicView) })
    return
  }

  const checkoutAttemptMatch = pathname.match(/^\/api\/prava\/checkout\/attempts\/([^/]+)(?:\/(confirm|reconcile))?$/)
  if (checkoutAttemptMatch) {
    handleCheckoutAttemptHttp(req, res, decodeURIComponent(checkoutAttemptMatch[1]), checkoutAttemptMatch[2] || null)
    return
  }

  // Compatibility endpoint for an older page. New clients call the durable
  // attempt reconciliation route above and never send session credentials.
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
