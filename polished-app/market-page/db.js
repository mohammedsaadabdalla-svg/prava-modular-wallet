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
}
