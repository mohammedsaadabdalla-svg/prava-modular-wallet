# Prava Full App

A single integrated app that wires the whole **Prava modular wallet** together on top of the
REST API + Shopify UCP + the GIF commerce agent — no separate servers needed.

```
Discover ──▶ Quote ──▶ Approve ──▶ Pay
  UCP          UCP       passkey    one-time token
  search       variant   (or OTP)   (or mandate)
```

## What it does

| Feature | Endpoint | Notes |
|---------|----------|-------|
| **Credit card wallet (reuse)** | `GET /api/cards` · `POST /api/cards/enroll` · `POST /api/cards/delete` | Enroll once with the hosted iframe, reuse `card_id` on later sessions/mandates |
| **Generate mandate** | `POST /api/mandate/create` · `GET /api/mandates` | `mandate_setup` session → passkey approval → standing mandate |
| **Approve a buy** | `POST /api/buy/session` · `GET /api/session/:id/result` · `POST /api/session/:id/revoke` | Create a payment session, open the approval URL, poll payment status |
| **Charge / report mandate** | `POST /api/mandate/:id/charge` · `POST /api/mandate/:id/charges/:txn/report` | Mint single-use credentials, settle APPROVED/DECLINED |
| **Mandate lifecycle** | `POST /api/mandate/:id/{pause,resume,cancel}` | Suspend / reactivate / revoke |
| **Register an agent** | `GET /api/agent/status` · `POST /api/agent/link` · `POST /api/agent/poll` · `POST /api/agent/unlink` | Requires the `prava` CLI (see below) |
| **Shopify UCP search** | `GET /api/ucp/search` · `GET /api/ucp/product` | Direct JSON-RPC to `catalog.shopify.com/api/ucp/mcp` — no CLI needed |
| **GIF commerce agent** | `POST /api/chat` (SSE) | Reasoning agent using the General Investigation Framework; can start a purchase approval |

## Run

```bash
node server.js
# → http://localhost:3400
```

### Environment variables

| Var | Default | Purpose |
|-----|---------|---------|
| `FULL_APP_PORT` | `3400` | HTTP port |
| `PRAVA_PUBLISHABLE_KEY` / `PRAVA_SECRET_KEY` | sandbox test keys | Prava API auth |
| `PRAVA_API_BASE` | `https://sandbox.api.prava.space` | sandbox base URL |
| `PRAVA_CUSTOMER_ID` / `PRAVA_CUSTOMER_EMAIL` | `demo_user_001` / `demo@example.com` | customer identity |
| `OPencode_API_KEY` / `OPencode_API_URL` / `AGENT_MODEL` | opencode defaults | GIF agent model |
| `PRAVA_CLI_PATH` | auto-detected (`@prava-sdk/cli` global, `../lib/prava-wrap`) | path to the `prava` CLI binary (agent registration) |

## Sandbox test card

`4622 9431 2313 7789` · CVV `757` · Exp `12/27` · OTP **`456789`** (if asked).

## Workflows

### 1. Build a reusable card wallet
1. **Cards → Add Card** → opens the Prava hosted iframe.
2. Enter the test card, approve with passkey/OTP.
3. The card appears in the list with its `card_id`.
4. Reuse that `card_id` when creating mandates or buying.

### 2. Generate a mandate
1. **Mandates → New Mandate** (optionally pass a saved `card_id`).
2. A `mandate_setup` session opens — approve once with your passkey.
3. The mandate becomes `active`; list it under **View Mandates**.
4. **Charge** it any time (no further passkey) → returns token + dynamic CVV, then **report** the outcome.

### 3. Approve a buy
1. **Approve a Buy** → product title + amount + currency (+ optional `card_id`).
2. A payment session is created; open the **Approval Page**.
3. Approve with passkey/OTP.
4. **Check Payment Status** polls `GET /api/session/:id/result` for the result / credentials.

### 4. Register an agent
1. **Agent → Generate Link** → opens a Prava approval URL (requires the `prava` CLI binary).
2. Approve in the browser, then **Check Approval** to get the `agentId`.

### 5. Search products (GIF agent)
1. **GIF Agent** tab → ask in natural language, e.g. *"find wireless headphones under $100 shipped to Singapore"*.
2. The agent applies the 6-layer GIF framework: loads your profile, searches UCP, cross-references sources.
3. When you decide, the agent calls `start_purchase_approval` and returns an approval URL for you to approve.

## Files

- `config.js` — all keys/ports/identity
- `prava-api.js` — REST client (sessions, cards, mandates, payment result, report)
- `ucp.js` — direct Shopify UCP MCP search/get-product
- `db.js` — SQLite (profile, source registry, decisions, session notes)
- `gif.js` — GIF system prompt + thinking levels
- `skill.md` — the GIF framework reference (injected into the agent)
- `server.js` — the unified HTTP server
- `index.html` — the single-page UI

## Notes

- Payment sessions are short-lived and single-use; quotes/approval URLs expire (~15 min).
- **Agent registration needs the `prava` CLI** (`@prava-sdk/cli`). Install it globally:
  `npm install -g @prava-sdk/cli`. The server auto-detects it (npm global dir, `../lib/prava-wrap`,
  or PATH) — override with `PRAVA_CLI_PATH`. Everything else (cards, mandates, buy approval,
  payment status, UCP search, GIF agent) uses the REST API + direct UCP and works without it.
- `lib/prava-wrap` is a portable launcher for the CLI (replaces the legacy Android path).
- Sandbox charge/report endpoints expect sandbox auth codes (`SANDBOX_OK`, response `00`).
