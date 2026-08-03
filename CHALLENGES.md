# CHALLENGES.md

Everything that slowed this project down, in one place — grouped by category and
ordered by how much it cost us. Where something still bites, the mitigation is noted.

---

## 1. Payment infrastructure (Prava sandbox) — highest friction

- **Visa network tokenization failures.** Hosted `vic/transact` returned
  `TOKEN_RESOLVE_ERROR: Could not resolve vProvisionedTokenId`; mandate charges came back
  Visa `DECLINED: expired authorization`. Network-level and outside app code — a healthy
  app still fails here.
- **Hardcoded 30s API timeout.** `prava-api.js` capped every request at 30s. A slow sandbox
  response flipped the state machine into `payment_session_unknown` (a deliberate no-retry
  state) even when the session had actually been created server-side.
- **API contract friction.** Guessed `POST /v1/checkout/sessions` → 404. Sent `totalAmount`
  → sandbox demanded `total_amount` + `purchase_context` (`VAL_2001`). The real contract
  lives in the SDK, not the docs.
- **Missing request signature.** A raw call to `/v1/wallet/shop/checkout` returns
  `AUTH_INVALID_SIGNATURE`; every wallet request must be Ed25519-signed with the agent key.
  The signing happens inside `wallet.js`, invisible to anyone calling the HTTP layer directly.
- **Session ownership scoping.** Passing `shopCheckout` a session minted under a different
  customer/agent returns `SHOP_SESSION_NOT_FOUND` — 404 on a valid id.

## 2. Agent identity

- **`AGENT_NOT_LINKED`.** No agent key (`~/.prava/agent.json`) or an unapproved link stops
  checkout before anything else — every wallet call signs with that key. This is exactly what
  broke the PR author's environment (missing `@prava-sdk/cli` / no agent key); the code was fine.
- **Delivery details gating.** A missing default address or contact phone blocks the quote
  entirely (`DELIVERY_DETAILS_REQUIRED`), so physical-goods checkout can't even begin.

## 3. LLM provider integration

- **Model access surprises.** The ChatGPT project key had no access to `gpt-4o` / `gpt-4o-mini`
  (`model_not_found`); only `gpt-5.6-sol` and `gpt-5.6-luna` were allowed.
- **`max_tokens` vs `max_completion_tokens`.** Newer models reject `max_tokens`
  (`unsupported_parameter`) and require `max_completion_tokens` instead.
- **Tools + reasoning conflict.** `gpt-5.6-sol` refuses function tools unless
  `reasoning_effort: 'none'` is set (or you move to `/v1/responses`).
- **Silent failures.** `callModel` had no HTTP status handling, so any API error came back as
  an empty assistant reply — this masked the model-access and token-param problems for a while.
  Now non-2xx responses emit an `agent.error` event instead.
- **Rate limiting.** The project is capped at 10k TPM. Each turn costs ~3900 input tokens
  (18-tool schema + history), so multi-turn checkout runs need ~1 request/minute spacing and
  hit `HTTP 429` mid-flow.
- **Model behavioural quirks.** `deepseek-v4-flash` would emit an empty `done` state with no
  tool calls; models would call `ask_user` and then not reliably continue after the answer.

## 4. Checkout state machine design

- **Human-in-the-loop is a hard rule.** The LLM can never authorize a payment — a passkey +
  UI confirm is required. The agent's job ends at `awaiting_approval`; anything claiming the
  model "approved" is by construction impossible.
- **Quote expiry.** Missing `expires_at` from a merchant → conservative 10-minute local expiry,
  so a quote can't silently become indefinitely payable.
- **Reusable, single-flight attempts.** `quoting → awaiting_confirmation →
  creating_payment_session → awaiting_approval → checkout_in_progress → paid`. A local state
  lock prevents a second payment session when the first request's network outcome is unknown.
- **Fresh-state resolution.** A variant missing from the product cache had to be re-fetched
  from Shopify and re-resolved rather than bouncing an error back to the model — the model
  otherwise just invents product/variant ids.

## 5. Interactive UI / AG-UI

- **Send-button bug.** The button's click handler passed the DOM event object into `send()`;
  fixed by checking `typeof overrideText === 'string'`.
- **`ask_user` wiring.** The form must surface as an `agent.interactive` event and the answers
  must come back as the next message; models don't reliably resume after it, so the prompt has
  to forbid guessing before the answer arrives.

## 6. Engineering & infrastructure

- **Port juggling.** Full-app on 3400, PR market agent on 3300, combined polished app on 3500.
  `market-page/server.js` must only bind when run directly (`process.argv[1]` guard), otherwise
  importing it as a module double-binds.
- **Process management.** Servers kept dying when the shell tool timed out; needed the
  `setsid nohup … & disown` pattern, and `pkill` races with restarts.
- **Headless environment.** No browser means the passkey/token flow can only be verified at the
  API level, never end-to-end visually.

## 7. Collaboration & Git

- **Slow network.** `git fetch` / `git push` routinely timed out; verification used
  `timeout`-wrapped `git ls-remote` against the SHA.
- **PR #1 (Kamfa).** Nine commits carrying an older duplicate state machine; the reported
  checkout failure turned out to be a missing agent key in his environment, not a code fault.
- **Replacing `main`.** Verified a clean fast-forward (main was an ancestor of the branch)
  before overwriting `main`, so no history was rewritten.

---

### Severity ordering

payment-infrastructure / network > LLM integration > agent identity > state-machine design >
UI / AG-UI > infrastructure > git / collaboration.
