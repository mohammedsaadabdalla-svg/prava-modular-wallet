import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.DASHBOARD_DB_PATH || path.resolve(__dirname, 'dashboard.db')

export const db = new DatabaseSync(DB_PATH)

db.exec(`
PRAGMA journal_mode = WAL;

-- Transaction history. Prava has no queryable order store — order_id / txn ids are
-- only returned transiently — so this local ledger is the surviving purchase history.
-- It merges with live mandate charges (GET /v1/mandates/{id} → charges[]) at read time.
CREATE TABLE IF NOT EXISTS transactions (
  txn_id        TEXT PRIMARY KEY,
  user_id       TEXT,
  type          TEXT,              -- one_time | mandate_charge | card_enroll
  merchant      TEXT,
  description   TEXT,
  amount        TEXT,
  currency      TEXT DEFAULT 'USD',
  status        TEXT,              -- APPROVED | DECLINED | PENDING
  card_last4    TEXT,
  source        TEXT,              -- local | prava
  created_at    TEXT
);

-- Local shopping cart. Shopify UCP carts are per-merchant; this is our single
-- persistent cart across sellers. Checkout groups items by seller_domain.
CREATE TABLE IF NOT EXISTS cart_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT,
  variant_id    TEXT,              -- gid://shopify/ProductVariant/…
  title         TEXT,
  unit_price    TEXT,
  currency      TEXT DEFAULT 'USD',
  quantity      INTEGER DEFAULT 1,
  seller_domain TEXT,
  image_url     TEXT,
  product_id    TEXT,
  created_at    TEXT
);

-- Price monitors: a product watched on Shopify UCP. Stores the variant snapshot +
-- last observed live price; polls refresh it via get_product.
CREATE TABLE IF NOT EXISTS price_monitors (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          TEXT,
  variant_id       TEXT,
  product_id       TEXT,
  title            TEXT,
  seller_domain    TEXT,
  image_url        TEXT,
  currency         TEXT DEFAULT 'USD',
  initial_price    TEXT,
  last_price       TEXT,
  last_checked_at  TEXT,
  created_at       TEXT
);
`)

const INSERT_TXN = db.prepare(`
  INSERT OR REPLACE INTO transactions (txn_id, user_id, type, merchant, description,
    amount, currency, status, card_last4, source, created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)
`)

const LIST_TXN = db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')

function addTransaction(t) {
  const n = (v) => (v === undefined || v === null ? null : v)
  INSERT_TXN.run(
    n(t.txn_id), n(t.user_id), n(t.type), n(t.merchant), n(t.description),
    n(t.amount), n(t.currency ?? 'USD'), n(t.status), n(t.card_last4),
    n(t.source ?? 'local'), n(t.created_at),
  )
  return t
}

function listTransactions(userId = 'demo_user_001', limit = 200) {
  return LIST_TXN.all(userId, limit)
}

// ── Cart ──
const GET_CART = db.prepare('SELECT * FROM cart_items WHERE user_id = ? ORDER BY created_at')
const GET_CART_ITEM = db.prepare('SELECT * FROM cart_items WHERE id = ?')
const INSERT_CART = db.prepare(`
  INSERT INTO cart_items (user_id, variant_id, title, unit_price, currency, quantity,
    seller_domain, image_url, product_id, created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)
`)
const UPDATE_CART_QTY = db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?')
const DELETE_CART_ITEM = db.prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?')
const CLEAR_CART = db.prepare('DELETE FROM cart_items WHERE user_id = ?')

// Add a variant to the cart; if the same variant already exists, bump quantity.
function addCartItem(userId, item) {
  const existing = GET_CART.all(userId).find(i => i.variant_id === item.variant_id && i.seller_domain === item.seller_domain)
  if (existing) {
    UPDATE_CART_QTY.run((existing.quantity || 0) + (item.quantity || 1), existing.id, userId)
    return { ...existing, quantity: (existing.quantity || 0) + (item.quantity || 1) }
  }
  INSERT_CART.run(
    userId, item.variant_id, item.title, item.unit_price, item.currency ?? 'USD',
    item.quantity ?? 1, item.seller_domain ?? null, item.image_url ?? null,
    item.product_id ?? null, new Date().toISOString(),
  )
  return GET_CART.all(userId).find(i => i.variant_id === item.variant_id && i.seller_domain === item.seller_domain)
}

function listCart(userId = 'demo_user_001') {
  return GET_CART.all(userId)
}

function updateCartQuantity(itemId, quantity, userId = 'demo_user_001') {
  const row = GET_CART_ITEM.get(itemId)
  if (!row || row.user_id !== userId) return null
  if (quantity <= 0) { DELETE_CART_ITEM.run(itemId, userId); return { deleted: true, id: itemId } }
  UPDATE_CART_QTY.run(quantity, itemId, userId)
  return GET_CART_ITEM.get(itemId)
}

function removeCartItem(itemId, userId = 'demo_user_001') {
  DELETE_CART_ITEM.run(itemId, userId)
  return { deleted: true, id: itemId }
}

function clearCart(userId = 'demo_user_001') {
  const n = CLEAR_CART.run(userId)
  return { cleared: Number(n.changes) }
}

// ── Price monitors ──
const INSERT_MONITOR = db.prepare(`
  INSERT INTO price_monitors (user_id, variant_id, product_id, title, seller_domain,
    image_url, currency, initial_price, last_price, last_checked_at, created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)
`)
const LIST_MONITORS = db.prepare('SELECT * FROM price_monitors WHERE user_id = ? ORDER BY created_at DESC')
const GET_MONITOR = db.prepare('SELECT * FROM price_monitors WHERE id = ? AND user_id = ?')
const UPDATE_MONITOR_PRICE = db.prepare('UPDATE price_monitors SET last_price = ?, last_checked_at = ? WHERE id = ?')
const DELETE_MONITOR = db.prepare('DELETE FROM price_monitors WHERE id = ? AND user_id = ?')

function addMonitor(userId, m) {
  const now = new Date().toISOString()
  INSERT_MONITOR.run(userId, m.variant_id, m.product_id ?? null, m.title, m.seller_domain,
    m.image_url ?? null, m.currency ?? 'USD', m.initial_price ?? m.last_price ?? null,
    m.last_price ?? m.initial_price ?? null, now, now)
  return GET_MONITOR.get(db.prepare('SELECT MAX(id) AS m FROM price_monitors WHERE user_id = ?').get(userId).m, userId)
}

function listMonitors(userId = 'demo_user_001') {
  return LIST_MONITORS.all(userId)
}

function getMonitor(id, userId = 'demo_user_001') {
  return GET_MONITOR.get(id, userId) || null
}

function updateMonitorPrice(id, price, userId = 'demo_user_001') {
  UPDATE_MONITOR_PRICE.run(price, new Date().toISOString(), id)
  return GET_MONITOR.get(id, userId)
}

function removeMonitor(id, userId = 'demo_user_001') {
  DELETE_MONITOR.run(id, userId)
  return { deleted: true, id }
}

console.log(`[db] ready → ${DB_PATH}`)

export default {
  addTransaction,
  listTransactions,
  addCartItem,
  listCart,
  updateCartQuantity,
  removeCartItem,
  clearCart,
  addMonitor,
  listMonitors,
  getMonitor,
  updateMonitorPrice,
  removeMonitor,
}
