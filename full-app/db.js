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

-- ── Order ledger: captures order_id / session_id / txn ids as they flow through
--    the Prava lifecycle. Prava has no queryable order store — order_id is only
--    returned transiently (session create, payment-result, mandate charge) and
--    cannot be looked up after the session expires — so this table is the only
--    surviving purchase history. ──
CREATE TABLE IF NOT EXISTS orders (
  order_id      TEXT PRIMARY KEY,
  session_id    TEXT,
  transaction_id TEXT,
  txn_ref_id    TEXT,
  mandate_id    TEXT,
  user_id       TEXT,
  type          TEXT,              -- checkout | mandate_setup | card_enroll | mandate_charge
  amount        TEXT,
  currency      TEXT DEFAULT 'USD',
  status        TEXT,              -- pending | awaiting_result | completed | failed | approved | declined
  description   TEXT,
  merchant      TEXT,
  source        TEXT,              -- rest | agent
  created_at    TEXT,
  updated_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_session ON orders(session_id);
CREATE INDEX IF NOT EXISTS idx_orders_txn ON orders(transaction_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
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

// ── Orders (ledger) ──
const UPSERT_ORDER = db.prepare(`
  INSERT OR REPLACE INTO orders (order_id, session_id, transaction_id, txn_ref_id, mandate_id,
    user_id, type, amount, currency, status, description, merchant, source, created_at, updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
`)
const GET_ORDER = db.prepare('SELECT * FROM orders WHERE order_id = ?')
const GET_ORDER_BY_SESSION = db.prepare('SELECT * FROM orders WHERE session_id = ? ORDER BY created_at DESC LIMIT 1')
const GET_ORDER_BY_TXN = db.prepare('SELECT * FROM orders WHERE transaction_id = ? ORDER BY created_at DESC LIMIT 1')
const LIST_ORDERS = db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT ?')
const UPDATE_ORDER_STATUS = db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE order_id = ?')
const UPDATE_ORDER_TXN = db.prepare('UPDATE orders SET transaction_id = ?, updated_at = ? WHERE order_id = ?')
const UPDATE_ORDER_TXNREF = db.prepare('UPDATE orders SET txn_ref_id = ?, updated_at = ? WHERE order_id = ?')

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

// ── Orders (ledger) ──
function n(v) { return v === undefined || v === null ? null : v }

// Record an order as it appears in a Prava response. Upserts on order_id.
// When order_id isn't known yet (session created but result not polled), the
// caller passes a synthetic key so the row can be updated later by session_id.
function recordOrder(o) {
  const now = o.updated_at || new Date().toISOString()
  const created = o.created_at || now
  UPSERT_ORDER.run(
    n(o.order_id), n(o.session_id), n(o.transaction_id), n(o.txn_ref_id), n(o.mandate_id),
    n(o.user_id), n(o.type), n(o.amount), n(o.currency ?? 'USD'), n(o.status ?? 'pending'),
    n(o.description), n(o.merchant), n(o.source ?? 'rest'), created, now,
  )
  return getOrder(o.order_id)
}

// Update an existing order's settlement status (and txn_ref_id) by session_id.
// Returns true if a row was updated, false otherwise (e.g. order never recorded).
function updateOrderBySession(sessionId, { status, txnRefId, transactionId, orderId } = {}) {
  const row = GET_ORDER_BY_SESSION.get(sessionId)
  if (!row) return false
  if (orderId && orderId !== row.order_id) {
    // order_id surfaced at payment-result — re-key the row to the real order_id.
    UPSERT_ORDER.run(
      n(orderId), n(row.session_id), n(transactionId ?? row.transaction_id),
      n(txnRefId ?? row.txn_ref_id), n(row.mandate_id), n(row.user_id), n(row.type),
      n(row.amount), n(row.currency), n(status ?? row.status), n(row.description),
      n(row.merchant), n(row.source), n(row.created_at), new Date().toISOString(),
    )
    const old = row.order_id
    db.exec(`DELETE FROM orders WHERE order_id = '${old.replace(/'/g, "''")}'`)
    return true
  }
  UPDATE_ORDER_STATUS.run(status ?? row.status, new Date().toISOString(), row.order_id)
  if (txnRefId) UPDATE_ORDER_TXNREF.run(txnRefId, new Date().toISOString(), row.order_id)
  if (transactionId) UPDATE_ORDER_TXN.run(transactionId, new Date().toISOString(), row.order_id)
  return true
}

// Update an order's status by its mandate transaction_id (mandate charges have no session).
function updateOrderByTxn(transactionId, { status, txnRefId, orderId } = {}) {
  const row = GET_ORDER_BY_TXN.get(transactionId)
  if (!row) return false
  UPDATE_ORDER_STATUS.run(status ?? row.status, new Date().toISOString(), row.order_id)
  if (txnRefId) UPDATE_ORDER_TXNREF.run(txnRefId, new Date().toISOString(), row.order_id)
  if (orderId && orderId !== row.order_id) {
    db.prepare('UPDATE orders SET order_id = ?, updated_at = ? WHERE order_id = ?').run(orderId, new Date().toISOString(), row.order_id)
  }
  return true
}

function getOrder(orderId) {
  if (!orderId) return null
  const row = GET_ORDER.get(orderId)
  return row || null
}

function listOrders(limit = 100) {
  return LIST_ORDERS.all(limit)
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
  recordOrder,
  updateOrderBySession,
  updateOrderByTxn,
  getOrder,
  listOrders,
}
