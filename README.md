# Prava Modular Wallet

An experimental, modular wallet prototype exploring [Prava](https://prava.space) payment primitives and agent-driven commerce flows. The repository contains several small apps/prototypes that exercise card enrollment, mandates, agent linking, and Shopify/UCP-style product discovery/checkout flows.

> **Status:** Experimental prototype. This repo is a working sandbox for exploring integration patterns; APIs, structure, and behavior may change.

## What's in this repo

### Root demo (simple modular wallet)
- `index.html`, `app.js`, `index.js` — minimal single-page demo + HTTP server.
- `card-enrollment.js` — card listing/deletion helpers.
- `mandate.js` — mandate setup/charge/report lifecycle helpers.
- `agent.js` — agent link/poll/status/unlink helpers (via Prava CLI).
- `ucp.js`, `shopify-ucp.js` — UCP product search/details/quote helpers.
- `lib/prava-wrap` — bundled Prava CLI wrapper used by the root demo.
- `card-enroll.html` — card enrollment page.

### App variants / experiments
- `full-app/` — integrated app that wires the Prava REST API, UCP, and a GIF commerce agent into one server/UI. See [`full-app/README.md`](full-app/README.md) for details and workflows.
- `polished-app/` — a more polished dashboard/market/landing UI prototype served by `polished-app/server.mjs`.
- `agent/` — agent-focused server/UI experiment.
- `test-harness/` — test harness / sandbox UI for exercising flows.
- `cutout-tool/` — image cutout/extraction utility scripts (Python/Node helpers).

### Documentation
- `CONTEXT.md` — file-by-file context for the root demo.
- `DESIGN.md`, `PRODUCT.md`, `CHALLENGES.md`, `ENDPOINTS.md`, `REPO_ANALYSIS.md` — design/product/analysis notes.
- `SHOPIFY_MERCHANTS_BY_COUNTRY.md`, `UCP_SERVICES_BY_CATEGORY.md` — reference notes.
- [`docs/INDEX.md`](docs/INDEX.md) — index of existing docs in this repository.

## Setup

### Requirements
- Node.js (ES modules; the root package is `"type": "module"`).
- npm (for installing dev dependencies).

### Install

```bash
npm install
```

## Run / test (factual)

From `package.json` (root):

```bash
npm test            # vitest run
npm run test:watch  # vitest
npm run test:coverage
```

App entry points (as currently defined in the repo):

```bash
node app.js                 # root demo server (defaults to PORT=3100)
node full-app/server.js     # full integrated app (defaults to FULL_APP_PORT=3400)
node polished-app/server.mjs # polished app (defaults to POLISHED_PORT=3500)
```

Some variants (for example agent registration in the full app) expect a `prava` CLI to be available; see the relevant app README/source for details.

## Environment

- A root [`.env.example`](.env.example) documents environment variables used by the polished app / agent model configuration and related tooling.
- The demos include sandbox/demo defaults in code for local experimentation. If you use your own credentials or endpoints, configure them via environment variables (do not commit secrets).
- `cutout-tool/extract-shoes.mjs` requires `OPENAI_API_KEY_IMAGES` (see `.env.example`).

## Notes

- This is a non-production experiment. Review code before using with real credentials or real payment flows.
- Existing docs and prototypes are kept in-place; see [`docs/INDEX.md`](docs/INDEX.md) for a map.

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE).
