# moduler — File Context

## `index.js`
Core utilities and shared helpers:
- **`apiReq(method, urlPath, body)`** — Makes authenticated HTTPS requests to the Prava API (`cfg.apiBase` + `cfg.secretKey`). Returns `{ status, body }`.
- **`pravaCli(args)`** — Executes the Prava CLI binary at `/tmp/prava-wrap` with `--json` flag and parses the JSON output.
- **`pravaCliRaw(args)`** — Same as `pravaCli` but returns raw string output (no JSON parsing).
- **`ok(res, data)` / `fail(res, status, msg)`** — HTTP response helpers used by the server.

## `app.js`
HTTP server (port 3100, configurable via `PORT` env var). Routes:
- `GET /` — Serves `index.html`
- `GET /api/cards` — List cards
- `POST /api/cards/delete` — Delete a card
- `GET /api/mandates` — List mandates
- `POST /api/mandate/create` — Create a mandate setup session
- `GET /api/session/:id/result` — Poll session result
- `GET /api/mandate/:id` — Get mandate details
- `POST /api/mandate/:id/charge` — Charge a mandate
- `POST /api/mandate/:id/charges/:txnId/report` — Report charge outcome
- `GET /api/agent/status` — Get agent status
- `POST /api/agent/link` — Generate agent link
- `POST /api/agent/poll` — Poll for agent approval
- `POST /api/agent/unlink` — Unlink agent
- `GET /api/ucp/search` — Search products
- `GET /api/ucp/product` — Get product details
- `POST /api/ucp/quote` — Get a price quote

## `card-enrollment.js`
Card management via Prava API:
- **`listCards()`** — Fetches active cards for `demo_user_001`.
- **`deleteCard(cardId)`** — Deletes a card by ID.

## `mandate.js`
Recurring payment mandate lifecycle:
- **`createMandateSetup(cardId?)`** — Creates a checkout session with `mandate_setup` intent, product details from `sandbox-config.js`, and optional preselected card.
- **`getSessionResult(sessionId)`** — Polls the session for completion/approval.
- **`chargeMandate(mandateId, amount)`** — Triggers a charge on an active mandate.
- **`reportCharge(mandateId, txnId, status, amount)`** — Reports settlement outcome (APPROVED/DECLINED) with sandbox auth codes.
- **`listMandates()`** / **`getMandate(id)`** — List/get mandates.
- **`cancelMandate(id)`** / **`pauseMandate(id)`** / **`resumeMandate(id)`** — Cancel, pause, or resume a mandate.

## `agent.js`
Agent linking and management:
- **`linkAgent(name, platform)`** — Runs `prava setup`, extracts the link URL and link ID from the response.
- **`pollLink(linkId)`** — Runs `prava setup poll`, extracts the Agent ID once approved.
- **`getStatus()`** — Parses `prava status` output for name, status, and agent ID.
- **`unlink()`** — Deletes `~/.prava/agent.json` to unlink the current agent.

## `ucp.js`
Universal Commerce Protocol — product discovery and checkout:
- **`searchProducts(query, opts)`** — Searches products via `prava shop search` with optional intent, merchant, ships-to, and cursor.
- **`getProduct(productId, merchant)`** — Gets detailed product info.
- **`quoteVariant(variantId, merchant, opts)`** — Gets a price quote for a variant with optional quantity/address.
- **`doCheckout(checkoutSessionId, token, cryptogram, opts)`** — Completes checkout with network token and cryptogram.
- **`listAddresses()`** / **`addAddress(address)`** — Manage shipping addresses.

## `index.html`
Single-page application frontend with four tabs:
- **Cards** — Lists saved cards, provides "Add Card" flow using test card `4622 9431 2313 7789` with OTP `456789`. Opens a Prava checkout popup for enrollment.
- **Mandates** — Lists active mandates with per-mandate "Charge $10" buttons. Provides mandate setup flow via popup approval. charge result view allows reporting APPROVED/DECLINED.
- **Agent** — Shows agent status, allows generating a link URL and polling for approval.
- **UCP Search** — Searches products via the Prava UCP API and displays results with price estimates.
