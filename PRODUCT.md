# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary user: an online shopper who wants a capable agent to do the tedious parts of
buying — research, comparison, claim-checking, and the checkout itself — without ever
handing over unbounded spending power.

Their situation: they know roughly what they want ("trail running shoes under $150",
"wireless headphones shipped to Singapore") but not which product, seller, or variant.
The job is *decide and buy*, not *browse*. They are willing to let software transact on
their behalf only if the authority it holds is bounded, visible, and revocable.

A second audience is the operator of the wallet itself — the same person, in a different
mode — reviewing what standing authority exists, what has been charged, and what is being
watched. That is the dashboard surface.

## Product Purpose

An agentic e-commerce system: a reasoning commerce agent that researches products across a
live merchant catalog, applies the user's personal profile, verifies claims, and can carry a
purchase all the way through checkout — paired with a wallet that holds the payment
instruments and the standing authorizations the agent draws on.

Success is a purchase the user would have made themselves, reached with less work, and with
an audit trail showing exactly what authority was used.

## Positioning

**The model can quote, but it can never authorize.** Checkout runs as a durable state
machine (`quote → user confirm → passkey approval → pay → reconcile`) in which the LLM's
tool surface is quote-only. Advancing past the quote requires an explicit human confirm and
a passkey approval; the agent physically cannot spend money on its own.

Spending authority is expressed as **mandates** — bounded, inspectable, pausable, revocable
standing authorizations with an approved amount, a remaining balance, a charge count, a
frequency, and a merchant scope. This is the mechanism a neighboring "AI shopping assistant"
could not truthfully copy: most either hold a raw card on file or ask for approval on every
action. Here the authority itself is the product primitive.

Not a differentiator: the underlying rail. See Capabilities and Constraints.

## Operating Context

Two surfaces, one product:

- **Agent / market** — a streaming chat where the user states intent, the agent researches
  and reasons, and a confirmation card appears when a real purchase is on the table. Tool
  calls are deliberately hidden; the user sees conclusions and decisions, not machinery.
  A thinking-level control (fast · direct / medium · cautious / extreme · thorough) trades
  latency for depth.
- **Wallet dashboard** — enrolled cards, one-time mandates, recurring mandates
  (subscriptions), price monitors with auto-checkout, a cart grouped by seller, and
  transaction history with a total-spent figure.

The agent's reasoning follows a documented investigation framework
(`polished-app/market-page/skill.md`): six analysis layers over a four-quadrant persistence
model that distinguishes durable personal facts from session-only intent, and referenced
world knowledge from live fetches that are used and discarded.

## Capabilities and Constraints

Confirmed and working:

- Card enrollment via a hosted payment iframe; list and remove cards.
- Mandate lifecycle: create (18 parameters), list, charge, report settlement outcome,
  pause, resume, cancel. One-time mandates are clamped to 7 days. Recurring horizons:
  weekly = 1 year, monthly = 2 years, yearly = 5 years.
- Subscriptions are recurring mandates, surfaced separately from one-time ones.
- Product discovery and quoting against Shopify UCP merchants.
- Price monitors: watch a variant, poll live price, auto-checkout at the live total.
- Local SQLite for cart, monitors, transaction ledger, and agent state.
- A background-removal utility (`cutout-tool/`, BRIA RMBG v1.4 via ONNX) that produces
  transparent PNG cut-outs from product photography.

Constraints future work must preserve:

- **Prava is a third-party payment rail this project consumes — it is not this team's
  product and must not be presented as the product's identity.** It supplies sessions,
  network tokens, mandates, and passkey approval. Shopify UCP supplies the merchant
  catalog. Both are dependencies, not the brand.
- The quote-only tool boundary is a safety property, not an implementation detail. No
  surface may imply the agent can complete a purchase unattended.
- Vanilla HTML/CSS/JS served by a plain Node `http` server — no framework, no build step,
  no bundler, and no external network requests for fonts or assets at runtime. Each page is
  a single self-contained file.
- Everything currently runs against the Prava **sandbox**. Test card and OTP values appear
  in the UI.

**Undecided:** the product name. "Prava Wallet" and "Commerce Agent" are placeholders
in the current code, and the team has stated it will be renamed. Because Prava is a vendor,
no new surface should adopt "Prava" as its own brand name. Until the rename, surfaces use a
neutral product-descriptive identity and the name is kept to a single, easily-changed place.

## Brand Commitments

No established brand exists yet. One binding visual constraint has been given by the team
for new work: a **cut-out collage** direction — explicitly *without* paper wrinkles, creases,
or distressed texture — executed minimal, clean, colored, and professional.

The existing dark navy dashboard and chat pages are incumbent evidence and anti-reference,
not an identity to preserve.

## Evidence on Hand

Real and usable:

- The working product itself: dashboard and agent chat, runnable locally.
- Named, factual dependencies: Prava (sessions, Visa network tokens, mandates, passkey
  approval), Shopify UCP merchants, SQLite.
- The documented investigation framework and endpoint reference (`ENDPOINTS.md`,
  `polished-app/market-page/skill.md`).
- `cutout-tool/` for producing transparent product cut-outs from real photography.

Absent — must not be fabricated:

- No customers, users, testimonials, case studies, press, partner logos, or funding.
- No usage counts, GMV, latency, accuracy, or savings metrics.
- No pricing, licensing, availability, or deployment claims.
- No security certifications or compliance attestations.

## Product Principles

1. **Authority is bounded, visible, and revocable.** Every surface should make it obvious
   what the agent is allowed to spend and how to take that back.
2. **The human holds the trigger.** Automate research, comparison, and preparation; never
   automate consent.
3. **Show conclusions, not machinery.** Tool calls, raw errors, and internal recovery stay
   model-side; the user sees decisions and state.
4. **State is durable and reconcilable.** A checkout survives reloads, timeouts, and closed
   popups, and can always be reconciled to a true outcome.
5. **Say only what is true.** The product is early and runs in sandbox; surfaces earn trust
   through the mechanism and its craft, never through invented proof.

## Accessibility & Inclusion

No product-specific standard has been established by the team. Baseline expectations apply:
keyboard-operable flows, visible focus, text contrast meeting WCAG AA, respect for
`prefers-reduced-motion`, and no meaning conveyed by color alone — particularly for the
transaction and mandate status badges, which currently rely on color plus an uppercase
label.
