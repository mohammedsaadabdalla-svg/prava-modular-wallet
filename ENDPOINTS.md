# Prava API Endpoints

> Official reference compiled from [docs.prava.space](https://docs.prava.space)

---

## REST API

**Base URLs:** `https://sandbox.api.prava.space` (sandbox, `sk_test_*`) / `https://api.prava.space` (production, `sk_live_*`)
**Auth:** `Authorization: Bearer {SECRET_KEY}`

### Sessions

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/v1/sessions` | Create a payment or mandate-setup session. Returns `session_id`, `session_token`, `iframe_url`. |
| GET | `/v1/sessions/{sessionId}/payment-result` | Poll for credentials after user completes card flow. Returns network token + dynamic CVV. |
| POST | `/v1/sessions/{sessionId}/report-status` | Report payment outcome (APPROVED/DECLINED) back to Prava & Visa. |
| POST | `/v1/sessions/{id}/revoke` | Revoke an active session immediately. |

### Cards

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/v1/listCards?customer_id={id}` | List enrolled cards (last4, brand, expiry, masked number, status). |
| POST | `/v1/deleteCard` | Delete a card and retire its network token. |

### Mandates

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/v1/mandates?customer_id={id}` | List standing mandates with approved/remaining amounts. |
| GET | `/v1/mandates/{id}` | Get one mandate with balance and full charge history. |
| POST | `/v1/mandates/{id}/charge` | Mint single-use card credentials against an active mandate — no passkey needed. |
| POST | `/v1/mandates/{id}/charges/{txnId}/report` | Report charge outcome (APPROVED/DECLINED) for settlement. |
| POST | `/v1/mandates/{id}/pause` | Suspend an active mandate. |
| POST | `/v1/mandates/{id}/resume` | Reactivate a paused mandate. |
| POST | `/v1/mandates/{id}/cancel` | Revoke a mandate permanently. |

---

## MCP Tools (for AI Agent integrations)

18 tools exposed via Model Context Protocol. Automatically discovered by MCP clients.

### Payments

| Tool | Description |
|------|-------------|
| `create_payment_session` | Create a session for a known total — returns `payment_url` for user approval. |
| `get_payment_status` | Check if user approved a session — returns `pending/completed/failed/not_found`. |

### Mandates

| Tool | Description |
|------|-------------|
| `create_mandate` | Start mandate setup — returns `approval_url` for passkey approval. |
| `list_mandates` | List standing mandates (excludes transient per-checkout mandates). |
| `get_mandate` | Get one mandate with spend and charge history. |
| `cancel_mandate` | Revoke a mandate — stops all future charges. |
| `pause_mandate` | Temporarily suspend a mandate. |
| `resume_mandate` | Reactivate a paused mandate. |

### Shopping

| Tool | Description |
|------|-------------|
| `shop_search` | Search products across merchants. |
| `shop_product` | Get product variants, options, and availability. |
| `shop_quote` | Lock a live price — returns `checkout_session_id` and exact total. |
| `shop_checkout` | Place the order with an approved payment session. |
| `shop_list_addresses` | List saved delivery addresses (masked). |
| `shop_add_address` | Add a delivery address. |
| `shop_set_default_address` | Set a saved address as default. |

### Account

| Tool | Description |
|------|-------------|
| `list_cards` | Return user's saved cards (masked — last4, brand, expiry). |
| `list_agents` | List connected agents. |
| `ping` | Health check — returns `{ pong: true }`. |

---

## CLI Commands (`prava` binary)

### Agent Setup

| Command | Description |
|---------|-------------|
| `prava setup --name <name> --platform <platform>` | Link an agent — generates Ed25519 keypair, returns approval URL. |
| `prava setup poll` | Wait for the link to be approved (shows progress dots). |
| `prava status` | Check linked agent status (active/pending/expired/no-agent). |

### Sessions

| Command | Description |
|---------|-------------|
| `prava sessions create --total-amount <amt> --currency <CUR> ...` | Create payment session — returns `payment_url` for user. |
| `prava sessions poll --session-id <id>` | Poll for credentials (up to 10 min). Returns token + cryptogram + expiry. |

### Shopping

| Command | Description |
|---------|-------------|
| `prava shop search --query <text>` | Search products across merchants. |
| `prava shop product --product-id <id> --merchant <domain>` | Get product details and variants. |
| `prava shop quote --variant-id <id> --merchant <domain>` | Get binding price quote. |
| `prava shop checkout --checkout-session-id <cs> --token <t> --cryptogram <c>` | Complete purchase. |
| `prava shop address list` | List saved delivery addresses. |
| `prava shop address add --first-name <n> --last-name <n> ...` | Add a delivery address. |
| `prava shop address set-default --address-id <id>` | Set default address. |

### Mandates

| Command | Description |
|---------|-------------|
| `prava mandate create --amount <amt> --currency <CUR>` | Set up a recurring mandate — returns approval URL. |
| `prava mandate list` | List mandates. |
| `prava mandate poll` | Wait for mandate to become active. |
| `prava mandate charge --mandate-id <id> --amount <amt>` | Charge a mandate — returns token + cryptogram. |
| `prava mandate report --mandate-id <id> --txn-id <id> --status <st>` | Report charge outcome. |
| `prava mandate cancel --mandate-id <id>` | Revoke a mandate. |

---

## SDK Methods (`@prava-sdk/core`)

| Method | Description |
|--------|-------------|
| `new PravaSDK({ publishableKey })` | Initialize the SDK with a `pk_test_*` or `pk_live_*` key. |
| `prava.collectPAN({ sessionToken, iframeUrl, container, onReady?, onChange?, onSuccess?, onError?, styles? })` | Mount PCI-compliant iframe for card entry. Returns `{ enrollmentId, last4, brand, expMonth, expYear }`. |
| `prava.destroy()` | Remove iframe from DOM, clean up event listeners. |
