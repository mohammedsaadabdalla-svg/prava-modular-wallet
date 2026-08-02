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

console.log(`[db] ready → ${DB_PATH}`)

export default {
  addTransaction,
  listTransactions,
}
