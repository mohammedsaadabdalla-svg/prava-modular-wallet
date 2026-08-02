import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.DASHBOARD_DB_PATH || path.resolve(__dirname, 'dashboard.db')

export const db = new DatabaseSync(DB_PATH)

db.exec(`
PRAGMA journal_mode = WAL;
`)

console.log(`[db] ready → ${DB_PATH}`)

export default {}
