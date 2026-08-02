# Prava Full-App — Critical Findings

> Identified via research of the Prava API specs (docs.prava.space), the full-app codebase, and external agentic-commerce sources.
> Priority-ordered. Each finding includes location, impact, and recommended fix.

---

## 1. Session `report-status` is missing (lifecycle step 5)

- **Location:** `prava-api.js` / `server.js` — no function, no route, no agent tool
- **Impact:** One-time checkout payments never settle with the network. One-time mandates are never `consumed`. Transactions stay in an open `awaiting_result` state forever.
- **Fix:** Add `reportSessionStatus()` → `POST /v1/sessions/{id}/report-status` + `/api/session/:id/report` route + agent tool.

---

## 2. `session_token` appended to `iframe_url`

- **Location:** `server.js:254-255`
- **Impact:** Violates the documented contract to pass `iframe_url` **verbatim** (it already embeds `?session=<session_id>`). Passing the JWT where a session ID is expected is the documented "Session preview failed: 404" failure mode.
- **Fix:** Pass `iframe_url` verbatim; do not add `session_token` as a query param.

---

## 3. No agent tool to poll `payment-result`

- **Location:** `server.js` TOOLS list (`start_purchase_approval` exists, but nothing reads credentials back)
- **Impact:** The user approves with passkey, but the agent/app never reads the credentials (`token` + `dynamic_cvv`). The flow dead-ends after handing out the approval URL.
- **Fix:** Add a `get_payment_result` tool + server-side poll with timeout.

---

## 4. Card enroll via `$0.00` checkout session

- **Location:** `server.js:506` (`/api/cards/enroll` uses `total_amount: '0.00'`, `integration_type: 'embedding'`)
- **Impact:** Not a documented enrollment mechanism. `total_amount` is the authorized amount cap — a `$0.00` cap mints a mandate capped at $0. Also, the `enrollmentId` (which IS the `card_id`) is returned client-side via `collectPAN()` and never captured/persisted server-side.
- **Fix:** Enroll via a real checkout (`addCard` flow) or a `mandate_setup` session (authorize-only). Capture the `enrollmentId` and store it as `card_id`.

---

## 5. Mandate-charge idempotency disabled

- **Location:** `prava-api.js:157` (`reference` defaults to `'ch_' + Date.now()`); neither route nor GIF tool forwards a caller reference
- **Impact:** Same `mandateId` + `reference` returns the original charge (`deduplicated: true`). Since every call gets a unique `Date.now()` reference, retry-safe dedup never triggers — a network retry mints a second credential.
- **Fix:** Thread a stable `reference` (order/invoice id) from the caller into `chargeMandate`; default to order id, not `Date.now()`; surface `deduplicated` in responses.

---

## 6. `amount_paid` default bug in report

- **Location:** `prava-api.js:169`
- **Impact:** `reportCharge` defaults `amount_paid` to `cfg.mandateAmount` regardless of the amount actually charged. Charge $40, report $10 → wrong balance/settlement.
- **Fix:** Require the actual charged amount; don't fall back to the config default silently.

---

## 7. Hard-coded secrets in config.js

- **Location:** `config.js:3` (`sk_test_81abd…`) and `config.js:14` (OpenCode key)
- **Impact:** A misconfigured deploy ships real credentials into VCS/logs. Env-first is present but the committed fallback is a leak risk.
- **Fix:** Env-only keys, fail fast if absent, rotate anything ever committed.

---

## 8. Unauthenticated app HTTP layer

- **Location:** `server.js` — `Access-Control-Allow-Origin: *` on all `/api/*` routes
- **Impact:** Anyone who can reach the server can mint mandate charges or create sessions with the merchant's secret key.
- **Fix:** Add bearer/API-key auth on the app layer; tighten CORS before it becomes a real service.

---

## 9. Credentials returned into LLM context

- **Location:** `server.js:239` (`handleStartPurchase` returns `token` + `dynamic_cvv` into the model context)
- **Impact:** A prompt-injected call could mint and exfiltrate a live credential. Tokens/CVVs should never enter the model's context window.
- **Fix:** Prefer server-side checkout (MCP path keeps credentials in the gateway) or encrypted payloads (agent-mode `encrypted_payload`).

---

## 10. No checkout executor (browser harness)

- **Location:** the whole app — no harness / merchant-checkout mechanism
- **Impact:** `token` + `dynamic_cvv` are returned but nothing can actually spend them at the merchant. The end-to-end buy loop is incomplete.
- **Fix:** Integrate the Prava Browser Harness (`prava shop checkout`) or a hosted merchant checkout step.

---

## 11. Merchant name "wallet" + `.example.com` URL

- **Location:** `config.js:7-11` (`name: 'Test Mart'`, `url: 'https://testmart.example.com'`); `server.js:511` (enroll uses `name: 'wallet'`)
- **Impact:** `merchant_details.name` is the destination merchant the cardholder sees on the checkout header and the merchant-of-record for Visa. `wallet` is wrong, and `.example.com` is a reserved domain that won't resolve — breaks Visa forwarding.
- **Fix:** Use the real merchant name + a real, resolvable `https://` URL.

---

## 12. No quote step — UCP stops at the variant's raw `checkout_url`

- **Location:** `index.html:448` (UCP search "Checkout URL" button just `alert()`s the URL); no `shop quote` semantic anywhere
- **Impact:** The UCP item price is item-only — shipping/tax land at quote. Without a quote step, there's no **binding total** (subtotal + shipping + tax) before the user commits, so the amount charged can drift from what was shown.
- **Fix:** Add a quote step (`prava shop quote` / UCP checkout session) that returns the final total + `checkout_session_id`, and pass that locked total into the buy session.

---

## Reference: the documented 5-step payment lifecycle

```
1. POST /v1/sessions                    → pin merchant + amount + customer
2. User card entry + passkey/OTP         → Prava hosted surface (no API)
3. GET /v1/sessions/{id}/payment-result  → token + dynamic_cvv (at awaiting_result)
4. Checkout with one-time token          → merchant's own checkout (Browser Harness)
5. POST /v1/sessions/{id}/report-status  → settle APPROVED/DECLINED
```

Steps 1–3 are scaffolded in the full-app. Step 5 is entirely missing; step 4 has no executor; step 3 is not reachable from the agent flow.
