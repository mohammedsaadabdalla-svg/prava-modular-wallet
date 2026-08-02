import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.AGENT_DB_PATH || path.resolve(__dirname, 'agent.db')

export const db = new DatabaseSync(DB_PATH)

db.exec(`
PRAGMA journal_mode = WAL;

-- ── Layer 3 Passive: Personal Profile ──
CREATE TABLE IF NOT EXISTS internal_passive_profile (
  user_id            TEXT PRIMARY KEY,
  age                INTEGER,
  weight_kg          REAL,
  height_cm          REAL,
  skin_tone          TEXT,
  sex                TEXT,
  health_conditions  TEXT,
  country            TEXT,
  region             TEXT,
  climate_zone       TEXT,
  culture_context    TEXT,
  voltage_standard   TEXT,
  plug_type          TEXT,
  internet_type      TEXT,
  gender             TEXT,
  status_tier        TEXT,
  salary_annual      REAL,
  owned_devices      TEXT,
  body_measurements  TEXT,
  dietary_identity   TEXT
);

-- ── Layer 4 Passive: External Source Registry ──
CREATE TABLE IF NOT EXISTS external_passive_sources (
  source_id         TEXT PRIMARY KEY,
  name              TEXT,
  domain            TEXT,
  jurisdiction      TEXT,
  endpoint_url      TEXT,
  api_type          TEXT,
  auth_required     INTEGER,
  cost              TEXT,
  query_template    TEXT,
  authority_tier    TEXT,
  update_frequency  TEXT,
  last_verified     TEXT,
  reliability_notes TEXT,
  attribute_tags    TEXT,
  maps_to_layer2    TEXT
);

-- ── Layer 6: Decision Log + Review Triggers ──
CREATE TABLE IF NOT EXISTS decisions (
  decision_id    TEXT PRIMARY KEY,
  user_id        TEXT,
  subject        TEXT,
  purpose        TEXT,
  chosen_option  TEXT,
  reasoning      TEXT,
  price_paid     REAL,
  currency       TEXT,
  decision_date  TEXT,
  review_trigger TEXT,
  review_date    TEXT
);

-- ── Session memory: shortlist / comparison (persisted for agent continuity) ──
CREATE TABLE IF NOT EXISTS session_notes (
  note_id    TEXT PRIMARY KEY,
  session_id TEXT,
  note_type  TEXT,
  content    TEXT,
  created_at TEXT
);

-- ── UCP product cache: snapshots of get_product results so the agent can look up
--    exact variant_id + seller_domain by product id instead of guessing. ──
CREATE TABLE IF NOT EXISTS ucp_products (
  product_id TEXT PRIMARY KEY,
  title      TEXT,
  snapshot   TEXT,
  fetched_at TEXT
);

-- ── UCP search-results index: every product returned by search_products is stored
--    here (full snapshot incl. variants + seller domains) so the agent can recover
--    the EXACT product_id/variant_id by title across turns without guessing. ──
CREATE TABLE IF NOT EXISTS search_results (
  product_id TEXT PRIMARY KEY,
  query      TEXT,
  title      TEXT,
  seller     TEXT,
  price_min  TEXT,
  price_max  TEXT,
  currency   TEXT,
  available  INTEGER,
  image_url  TEXT,
  snapshot   TEXT,
  searched_at TEXT
);

-- A checkout is a long-running state machine, not an LLM turn.  Keep only
-- non-sensitive references here: never write Prava session tokens, card
-- credentials, or raw provider responses to SQLite.
CREATE TABLE IF NOT EXISTS checkout_attempts (
  attempt_id                  TEXT PRIMARY KEY,
  user_id                     TEXT NOT NULL,
  status                      TEXT NOT NULL,
  product_id                  TEXT NOT NULL,
  variant_id                  TEXT NOT NULL,
  seller_domain               TEXT NOT NULL,
  seller_name                 TEXT,
  merchant_url                TEXT,
  product_title               TEXT NOT NULL,
  variant_title               TEXT,
  variant_options             TEXT,
  quantity                    INTEGER NOT NULL DEFAULT 1,
  item_price                  TEXT,
  currency                    TEXT DEFAULT 'USD',
  quote_data                  TEXT,
  checkout_session_id         TEXT,
  quote_expires_at            TEXT,
  quote_attempts              INTEGER NOT NULL DEFAULT 0,
  prava_session_id            TEXT,
  payment_session_expires_at  TEXT,
  payment_txn_ref_id          TEXT,
  merchant_order_id           TEXT,
  final_amount                TEXT,
  last_error_code             TEXT,
  last_error_message          TEXT,
  last_http_status            INTEGER,
  last_response_id            TEXT,
  checkout_started_at         TEXT,
  completed_at                TEXT,
  created_at                  TEXT NOT NULL,
  updated_at                  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS checkout_attempts_user_status_idx
  ON checkout_attempts (user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS checkout_attempts_variant_idx
  ON checkout_attempts (user_id, variant_id, seller_domain, updated_at DESC);
`)

const PROFILE = db.prepare('SELECT * FROM internal_passive_profile WHERE user_id = ?')
const PROFILE_UPSERT = db.prepare(`
  INSERT INTO internal_passive_profile (user_id, age, weight_kg, height_cm, skin_tone, sex,
    health_conditions, country, region, climate_zone, culture_context, voltage_standard,
    plug_type, internet_type, gender, status_tier, salary_annual, owned_devices,
    body_measurements, dietary_identity)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(user_id) DO UPDATE SET
    age=excluded.age, weight_kg=excluded.weight_kg, height_cm=excluded.height_cm,
    skin_tone=excluded.skin_tone, sex=excluded.sex, health_conditions=excluded.health_conditions,
    country=excluded.country, region=excluded.region, climate_zone=excluded.climate_zone,
    culture_context=excluded.culture_context, voltage_standard=excluded.voltage_standard,
    plug_type=excluded.plug_type, internet_type=excluded.internet_type, gender=excluded.gender,
    status_tier=excluded.status_tier, salary_annual=excluded.salary_annual,
    owned_devices=excluded.owned_devices, body_measurements=excluded.body_measurements,
    dietary_identity=excluded.dietary_identity
`)

const LIST_SOURCES = db.prepare('SELECT * FROM external_passive_sources ORDER BY source_id')
const GET_SOURCE = db.prepare('SELECT * FROM external_passive_sources WHERE source_id = ?')
const INSERT_SOURCE = db.prepare(`
  INSERT OR REPLACE INTO external_passive_sources (source_id, name, domain, jurisdiction,
    endpoint_url, api_type, auth_required, cost, query_template, authority_tier,
    update_frequency, last_verified, reliability_notes, attribute_tags, maps_to_layer2)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
`)

const INSERT_DECISION = db.prepare(`
  INSERT OR REPLACE INTO decisions (decision_id, user_id, subject, purpose, chosen_option,
    reasoning, price_paid, currency, decision_date, review_trigger, review_date)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)
`)

const LIST_DECISIONS = db.prepare('SELECT * FROM decisions ORDER BY decision_date DESC LIMIT ?')

const INSERT_NOTE = db.prepare(`
  INSERT OR REPLACE INTO session_notes (note_id, session_id, note_type, content, created_at)
  VALUES (?,?,?,?,?)
`)
const LIST_NOTES = db.prepare('SELECT * FROM session_notes WHERE session_id = ? ORDER BY created_at')

function getProfile(userId = 'demo_user') {
  const row = PROFILE.get(userId)
  if (!row) return { user_id: userId, profile_exists: false }
  const out = { ...row }
  for (const k of ['health_conditions', 'owned_devices', 'body_measurements']) {
    try { if (out[k]) out[k] = JSON.parse(out[k]) } catch {}
  }
  out.profile_exists = true
  return out
}

function upsertProfile(userId, fields) {
  const cur = getProfile(userId)
  const merged = { ...cur, ...fields }
  const bool = (v) => (v === true || v === 1 ? 1 : 0)
  PROFILE_UPSERT.run(
    userId, merged.age ?? null, merged.weight_kg ?? null, merged.height_cm ?? null,
    merged.skin_tone ?? null, merged.sex ?? null,
    merged.health_conditions ? JSON.stringify(merged.health_conditions) : null,
    merged.country ?? null, merged.region ?? null, merged.climate_zone ?? null,
    merged.culture_context ?? null, merged.voltage_standard ?? null, merged.plug_type ?? null,
    merged.internet_type ?? null, merged.gender ?? null, merged.status_tier ?? null,
    merged.salary_annual ?? null,
    merged.owned_devices ? JSON.stringify(merged.owned_devices) : null,
    merged.body_measurements ? JSON.stringify(merged.body_measurements) : null,
    merged.dietary_identity ?? null,
  )
  return getProfile(userId)
}

function listSources() {
  return LIST_SOURCES.all().map(s => {
    try { s.attribute_tags = JSON.parse(s.attribute_tags) } catch {}
    try { s.maps_to_layer2 = JSON.parse(s.maps_to_layer2) } catch {}
    return s
  })
}

function getSource(sourceId) {
  const s = GET_SOURCE.get(sourceId)
  if (!s) return null
  try { s.attribute_tags = JSON.parse(s.attribute_tags) } catch {}
  try { s.maps_to_layer2 = JSON.parse(s.maps_to_layer2) } catch {}
  return s
}

function addSource(source) {
  const n = (v) => (v === undefined ? null : v)
  INSERT_SOURCE.run(
    n(source.source_id), n(source.name), n(source.domain), n(source.jurisdiction),
    n(source.endpoint_url), n(source.api_type), n(source.auth_required) ? 1 : 0,
    n(source.cost), n(source.query_template), n(source.authority_tier),
    n(source.update_frequency), n(source.last_verified), n(source.reliability_notes),
    n(source.attribute_tags) ? JSON.stringify(source.attribute_tags) : null,
    n(source.maps_to_layer2) ? JSON.stringify(source.maps_to_layer2) : null,
  )
  return getSource(source.source_id)
}

function recordDecision(d) {
  const n = (v) => (v === undefined ? null : v)
  INSERT_DECISION.run(
    n(d.decision_id), n(d.user_id), n(d.subject), n(d.purpose), n(d.chosen_option),
    n(d.reasoning), n(d.price_paid), n(d.currency ?? 'USD'),
    n(d.decision_date), n(d.review_trigger), n(d.review_date),
  )
  return d
}

function listDecisions(limit = 10) {
  return LIST_DECISIONS.all(limit)
}

function addNote(note) {
  INSERT_NOTE.run(note.note_id, note.session_id, note.note_type, note.content, note.created_at)
  return note
}

function listNotes(sessionId) {
  return LIST_NOTES.all(sessionId)
}

// ── UCP product cache ──
const UPSERT_PRODUCT = db.prepare(`
  INSERT OR REPLACE INTO ucp_products (product_id, title, snapshot, fetched_at)
  VALUES (?,?,?,?)
`)
const GET_PRODUCT = db.prepare('SELECT * FROM ucp_products WHERE product_id = ?')
const LIST_PRODUCTS = db.prepare('SELECT * FROM ucp_products ORDER BY fetched_at DESC LIMIT 50')

function cacheProduct(productId, title, snapshot) {
  UPSERT_PRODUCT.run(productId, title, JSON.stringify(snapshot), new Date().toISOString())
  return snapshot
}

function getCachedProduct(productId) {
  const row = GET_PRODUCT.get(productId)
  if (!row) return null
  try { return { product_id: row.product_id, title: row.title, snapshot: JSON.parse(row.snapshot), fetched_at: row.fetched_at } }
  catch { return null }
}

function listCachedProducts() {
  return LIST_PRODUCTS.all().map(row => {
    try { return { product_id: row.product_id, title: row.title, snapshot: JSON.parse(row.snapshot), fetched_at: row.fetched_at } }
    catch { return null }
  }).filter(Boolean)
}

// ── UCP search-results index ──
const UPSERT_SEARCH = db.prepare(`
  INSERT OR REPLACE INTO search_results (product_id, query, title, seller, price_min,
    price_max, currency, available, image_url, snapshot, searched_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)
`)
const GET_SEARCH = db.prepare('SELECT * FROM search_results WHERE product_id = ?')
const LIST_SEARCH = db.prepare('SELECT * FROM search_results ORDER BY searched_at DESC LIMIT 50')

// Persist every product from a search so the agent can recover exact ids later.
function cacheSearchResults(results, query) {
  const now = new Date().toISOString()
  for (const r of results) {
    const first = r.variants?.[0]
    UPSERT_SEARCH.run(
      r.id, query, r.title || null, first?.seller || first?.seller_domain || null,
      r.price_range?.min ?? null, r.price_range?.max ?? null, r.price_range?.currency ?? 'USD',
      first?.available === false ? 0 : 1, r.media?.[0]?.url || null,
      JSON.stringify(r), now,
    )
  }
  return results.length
}

// Recover a previously searched product by id or title match (returns snapshot).
function getSearchResult(productId) {
  const row = GET_SEARCH.get(productId)
  if (!row) return null
  return hydrateSearch(row)
}

// Full product snapshot for a product from the search index.
function getSearchSnapshot(productId) {
  const row = GET_SEARCH.get(productId)
  if (!row) return null
  try { return JSON.parse(row.snapshot) } catch { return null }
}

// Best-effort recovery by title keyword (e.g. "Reef Neptune").
function findSearchByTitle(keyword) {
  if (!keyword) return null
  const rows = LIST_SEARCH.all()
  const needle = keyword.toLowerCase()
  let best = null
  for (const row of rows) {
    if (row.title && row.title.toLowerCase().includes(needle)) { best = row; break }
  }
  return best ? hydrateSearch(best) : null
}

function listSearchIndex() {
  return LIST_SEARCH.all().map(hydrateSearch).filter(Boolean)
}

function hydrateSearch(row) {
  try {
    const snapshot = JSON.parse(row.snapshot)
    return {
      product_id: row.product_id, query: row.query, title: row.title,
      seller: row.seller, price_min: row.price_min, price_max: row.price_max,
      currency: row.currency, available: !!row.available, image_url: row.image_url,
      searched_at: row.searched_at, snapshot,
    }
  } catch { return null }
}

// ── Durable checkout attempts ──
const INSERT_CHECKOUT = db.prepare(`
  INSERT INTO checkout_attempts (
    attempt_id, user_id, status, product_id, variant_id, seller_domain,
    seller_name, merchant_url, product_title, variant_title, variant_options,
    quantity, item_price, currency, quote_data, checkout_session_id,
    quote_expires_at, quote_attempts, prava_session_id, payment_session_expires_at,
    payment_txn_ref_id, merchant_order_id, final_amount, last_error_code,
    last_error_message, last_http_status, last_response_id, checkout_started_at,
    completed_at, created_at, updated_at
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
`)
const GET_CHECKOUT = db.prepare('SELECT * FROM checkout_attempts WHERE attempt_id = ? AND user_id = ?')
const LIST_ACTIVE_CHECKOUTS = db.prepare(`
  SELECT * FROM checkout_attempts
  WHERE user_id = ?
    AND status NOT IN ('paid', 'payment_failed', 'quote_failed', 'quote_expired', 'cancelled')
  ORDER BY updated_at DESC
  LIMIT ?
`)
const FIND_REUSABLE_CHECKOUT = db.prepare(`
  SELECT * FROM checkout_attempts
  WHERE user_id = ? AND variant_id = ? AND seller_domain = ?
    AND status IN ('quoting', 'awaiting_confirmation', 'creating_payment_session', 'awaiting_approval')
  ORDER BY updated_at DESC
  LIMIT 1
`)

const CHECKOUT_COLUMNS = new Set([
  'status', 'seller_name', 'merchant_url', 'product_title', 'variant_title',
  'variant_options', 'quantity', 'item_price', 'currency', 'quote_data',
  'checkout_session_id', 'quote_expires_at', 'quote_attempts', 'prava_session_id',
  'payment_session_expires_at', 'payment_txn_ref_id', 'merchant_order_id',
  'final_amount', 'last_error_code', 'last_error_message', 'last_http_status',
  'last_response_id', 'checkout_started_at', 'completed_at',
])

function hydrateCheckout(row) {
  if (!row) return null
  const out = { ...row }
  for (const key of ['variant_options', 'quote_data']) {
    try { if (out[key]) out[key] = JSON.parse(out[key]) } catch { out[key] = null }
  }
  return out
}

function createCheckoutAttempt(attempt) {
  const now = new Date().toISOString()
  INSERT_CHECKOUT.run(
    attempt.attempt_id, attempt.user_id, attempt.status || 'quoting', attempt.product_id,
    attempt.variant_id, attempt.seller_domain, attempt.seller_name || null,
    attempt.merchant_url || null, attempt.product_title, attempt.variant_title || null,
    attempt.variant_options ? JSON.stringify(attempt.variant_options) : null,
    attempt.quantity || 1, attempt.item_price || null, attempt.currency || 'USD',
    attempt.quote_data ? JSON.stringify(attempt.quote_data) : null,
    attempt.checkout_session_id || null, attempt.quote_expires_at || null,
    attempt.quote_attempts || 0, attempt.prava_session_id || null,
    attempt.payment_session_expires_at || null, attempt.payment_txn_ref_id || null,
    attempt.merchant_order_id || null, attempt.final_amount || null,
    attempt.last_error_code || null, attempt.last_error_message || null,
    attempt.last_http_status || null, attempt.last_response_id || null,
    attempt.checkout_started_at || null, attempt.completed_at || null, now, now,
  )
  return getCheckoutAttempt(attempt.attempt_id, attempt.user_id)
}

function getCheckoutAttempt(attemptId, userId = 'demo_user') {
  return hydrateCheckout(GET_CHECKOUT.get(attemptId, userId))
}

function updateCheckoutAttempt(attemptId, patch, userId = 'demo_user') {
  const entries = Object.entries(patch).filter(([key]) => CHECKOUT_COLUMNS.has(key))
  if (!entries.length) return getCheckoutAttempt(attemptId, userId)
  const fields = []
  const values = []
  for (const [key, value] of entries) {
    fields.push(`${key} = ?`)
    values.push(['variant_options', 'quote_data'].includes(key) && value !== null && typeof value === 'object'
      ? JSON.stringify(value)
      : value)
  }
  fields.push('updated_at = ?')
  values.push(new Date().toISOString(), attemptId, userId)
  db.prepare(`UPDATE checkout_attempts SET ${fields.join(', ')} WHERE attempt_id = ? AND user_id = ?`).run(...values)
  return getCheckoutAttempt(attemptId, userId)
}

function listActiveCheckoutAttempts(userId = 'demo_user', limit = 10) {
  return LIST_ACTIVE_CHECKOUTS.all(userId, limit).map(hydrateCheckout)
}

function findReusableCheckoutAttempt(userId, variantId, sellerDomain) {
  return hydrateCheckout(FIND_REUSABLE_CHECKOUT.get(userId, variantId, sellerDomain))
}

function findCachedVariant(productId, variantId, sellerDomain) {
  const candidates = productId ? [getCachedProduct(productId)] : listCachedProducts()
  for (const product of candidates) {
    if (!product?.snapshot) continue
    const variant = (product.snapshot.variants || []).find(v =>
      v.id === variantId && v.seller_domain === sellerDomain)
    if (variant) return { product, variant }
  }
  // Fall back to the search-results index (full snapshots persisted on search).
  const searchSnap = productId ? getSearchSnapshot(productId) : null
  if (searchSnap) {
    const variant = (searchSnap.variants || []).find(v =>
      v.id === variantId && v.seller_domain === sellerDomain)
    if (variant) return { product: { product_id: productId, title: searchSnap.title || null, snapshot: searchSnap }, variant }
  }
  return null
}

// ── No seeded sources. The agent must DISCOVER authoritative sources
//    via search_web + webfetch and register them with add_data_source. ──

console.log(`[db] ready → ${DB_PATH} (${listSources().length} sources in registry — agent discovers & adds)`)

export default {
  getProfile,
  upsertProfile,
  listSources,
  getSource,
  addSource,
  recordDecision,
  listDecisions,
  addNote,
  listNotes,
  cacheProduct,
  getCachedProduct,
  listCachedProducts,
  cacheSearchResults,
  getSearchResult,
  getSearchSnapshot,
  findSearchByTitle,
  listSearchIndex,
  createCheckoutAttempt,
  getCheckoutAttempt,
  updateCheckoutAttempt,
  listActiveCheckoutAttempts,
  findReusableCheckoutAttempt,
  findCachedVariant,
}
