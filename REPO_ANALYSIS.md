# REPO_ANALYSIS.md

Independent analysis of **12 public GitHub repos** across the agentic-commerce / agentic-payments
landscape, grouped into 4 clusters. Each cluster was investigated by a separate agent that read the
full commit history (`.commits`), per-commit file changes (`.files` A/M/D), HEAD file tree
(`.tree`), author distribution (`.authors`), and monthly cadence (`.byMonth`) of each repo. All
findings cite hashes, dates, and paths drawn from those histories.

---

## Cluster A — Prava consumer buying agents (Agentic Commerce Hackathon 2026)

| Repo | Commits | Span | Authors |
|---|---|---|---|
| `hkarekar403/TravelGuard24` | 73 | 2026-07-24 → 08-03 | 1 (solo) |
| `pulkitmoolchandani/grocery-checkout-payment` | 17 | 2026-08-01 → 08-02 (≈23 h) | 1 |
| `shahaziya13/voyage-ai` | 11 | 2026-08-02 (≈2 h) | 1 |

**Per-repo**
- **TravelGuard24 (73)** — design-first solo build. A 7-day dead zone (.gitignore only), then a 3-day
  71-commit blitz (38/28/5). Writes `docs/policy-engine.md` spec before engine code; Prava+Duffel
  clients wired early (`955e8a3`, `ad63126`). Churn hotspot `public/index.html` (23 edits),
  `src/server/server.ts` (17). Ends with deliberate submission polish (demo video, live link,
  `render.yaml`) and repo hygiene (removes `.claude/settings.json` — the only deletion in history).
- **grocery-checkout-payment (17)** — a public port of private agent work (commit subjects name
  internal ticket `LMTLY-279` and "the AWS branch"). Borne-long backend ported as a Python `DAEMON`
  layer; Prava arrives at commit #5 (`3c1f313`, 08-02 00:32) then credentials made env-driven
  (`72c1b4e`). Hotspot `tars-server/src/server.js` (10/17 commits). Test-after-fix culture but no
  README; stops mid-hardening on a working provider fix.
- **voyage-ai (11)** — entire lifecycle in 112 minutes (16:31→18:22). Big-bang scaffold; Prava
  designed-in from commit 1 (`backend/app/services/prava_service.py`,
  `frontend/components/PravaCheckout.tsx`). Biggest structural change is rolling back a frontend
  **git submodule** to a real folder (`970a885`→`b996ecc`). Last ~60% of commits are Render/Vercel
  CORS+deploy plumbing, not product. AI-assist markers (`AGENTS.md`, `CLAUDE.md`).

**Cluster patterns**
1. **All solo, all deadline-compressed to one burst** (Aug 1–3), all no-merges.
2. **Same rail, same shape**: each dedicates a first-class module to Prava and wires it early
   (day 1, commit #5, or commit #1).
3. **No conventional-commit discipline**; descriptive prose subjects.
4. **Commit volume tracks documentation + test culture**, not sheer effort: TravelGuard has a spec
   doc, tests-per-feature, 10 README rewrites and richest history; voyage has the weakest tests and
   thinnest history.
5. **"Polish-tail" signal**: only the repo that treated git history as a submission artifact
   (docs+video+deploy+hygiene — TravelGuard) reads as genuinely *finished*.

---

## Cluster B — Prava finance & payment-rail (thin-tier)

| Repo | Commits | Span | Authors |
|---|---|---|---|
| `rohitroy-github/finops-pilot-app` | 11 | 08-01 → 03 (~29 h) | 1 |
| `prajwalsuryawanshi/prava-payments` | 3 | 2026-07-15 (3 h) | 1 |
| `agg111/agentic_payments` | 2 | 2025-11-15 (1 h) | 1 |

**Per-repo**
- **finops-pilot-app (11)** — the only genuinely *evolved* repo: incremental layering (home →
  LINQ notifications → OpenAI pricing → console/event logging → mandates). Prava present at T0 in
  the initial 53-file commit, extended to mandates later (`faf480d`). Has real end-to-end Prava
  capture (`dev.eventlog_analysis.json` → "APPROVED"). **Zero tests**; dead-ends (`usecases/page`
  deleted, backup `.tsx` leaked) and a 4-commit README-smash tail.
- **prava-payments (3)** — NOT a stub. One big-bang commit ships a full typed sync/async Python
  SDK + 5 test files + MkDocs + CI (ruff, mypy --strict, pytest) + PyPI trusted-publisher config.
  Next 2 commits are pure release plumbing. Complete, released-grade, stable. **Commit-count wildly
  understates effort** (~1,000+ lines + tests + docs + CI in one commit).
- **agentic_payments (2)** — functional but raw prototype (agent marketplace: search/summarize/
  translate, USDC via **Locus MCP**, surge pricing, Next.js frontend). Payment rail is **NOT Prava**.
  Committed `__pycache__` bytes, one-line README, history = "dump, then fix a submodule mistake".
  Closest to abandoned/incomplete. Note: predates the 2026 cohort (2025-11).

**Explicit insights**
1. **Commit count is a poor proxy for effort or completeness.** The 3-commit SDK repo
   (`prava-payments`) is complete and production-shaped; the 11-commit repo has zero tests; the
   2-commit repo has ~1,500 lines of working code. Quantity reveals *workflow narrative*, not value.
2. **Test culture is inversely correlated with commit count here** — the fewest-commit SDK has the
   best quality gates; the most-committed has none.
3. Two of three are big-bang one-shot deliverables; only finops shows true *feature evolution*.
4. Even "Prava" repos may not integrate Prava — scope-check the tree, not the description.

## Cluster C — Agentic Checkout Protocol (ACP) ecosystem (infrastructure)

| Repo | Commits | Span | Authors |
|---|---|---|---|
| `nekuda-ai/acp-validator-cli` | 16 | 2025-10-09 → 10-20 | 3 humans |
| `nekuda-ai/ACP-Checkout-Gateway` | 9 | 2025-10-09 → 2026-01-26 | 3 humans |
| `mahesh-rajawat/magento-module-agentic-commerce-checkout` | 9 | 2026-04-18 → 04-20 (still) | 1 (Pinja engineer) |

**Per-repo**
- **acp-validator-cli (16)** — most disciplined of the trio: near-uniform conventional commits,
  semver 0.1.0→0.1.1, Apache-2.0, real PR workflow (merge #2 + external contributor Pierre Gordon),
  CI publish with npm provenance. Initial commit already carried a 12-file Vitest suite (151 test
  cases) + spec. Hotspot `package.json`. **Process cracks**: CI publish gate *removes* the test
  step (`3323a76`); package/version drift (0.1.1 vs cli 0.1.0, name mismatch).
- **ACP-Checkout-Gateway (9)** — production-shaped server (Express + DynamoDB + SAM, webhook Lambda,
  SQS/DLQ) with rich `docs/`. Early commits are sharp spec-compliance fixes (201 vs 200 with matching
  e2e). Jan-2026: spec-pull tooling + bump to 2026-01-16. Meta-data cracks: package.json `ISC` vs
  LICENSE Apache-2.0, `test` is a stub, stale README reference to a deleted `src/types.ts`.
- **magento ACP module (9)** — solo but professional (Pinja). One huge initial commit (UCP cart/
  catalog/order/checkout interfaces), a late **capabilities chain** via PR #1 (`e77210a`),
  one mega-phpcs+behavior commit (`789e7c2`, mixes style+bug). CHANGELOG.md + composer 1.0.0 added
  final day. No CI, no tests.

**Contrast vs hackathon repos**: true org presence (multi-employee Nekuda + outside PR + named
corporate engineer), real release discipline (semver/CHANGELOG/provenance/publish), and provenance
signals — but with measurable hygiene cracks (CI skipping its own tests, license drift). These
treat git as **distribution infra**, while hackathon repos treat it as a submission artifact.

## Cluster D — x402 security & credit layer

| Repo | Commits | Span | Authors |
|---|---|---|---|
| `presidio-v/presidio-hardened-x402` | 127 | 2026-04-01 → 08-03 | 1 + dependabot |
| `dario933/x402guard` | 20 | 2026-06-20 → 22 (3 d) | 1 |
| `capGoblin/Aegis402` | 22 | 2025-12-31 → 2026-01-23 | 1 |

**presidio-hardened-x402 (127)** — the reference-quality, security-first infrastructure repo.
- **Security built-in from the first commit**: v0.1.0 `ef46d0a` ships PII redaction, spend policy,
  replay protection, audit + `SECURITY.md`/CI/CodeQL/Scorecard together.
- **Phased**: build (Apr–May) → explicit hardening tail (Jun–Aug) full of formal audit reports
  (`SECURITY-AUDIT-2026-06-03.md`, 3 committed), Atheris fuzzing of canonicalization/digest
  (`31786b0`), replay-fingerprint rounding fix, CWE-312 signing-key leak fix, intercept on the
  logger, coverage/complexity gates, CVE/GHSA-pinned deps, SLSA L3, OIDC publishing, SHA-pinned
  actions, read-only CI perms.
- **Closed-loop SDLC**: stable finding IDs (F1–F9, F-A/B, F-01…09) closed across weeks with releases.
  A genuine `audit→fix→release` cadence seen in no other repo.

**x402guard (20)** — 3-day sprint; the product *is* a scanner (approval/fail-open/ERC20 rules, CI
self-scan). Hardens its **own** infra once, late, in a single oxidative commit (`0e19c7f`): timing-safe
admin key, rate-limit, URL validation, safe-href. No fuzzing/audit depth; short habit.

**Aegis402 (22)** — consumer-facing capital/credit-layer prototype. **Zero security-named commits**
(grep=0), no SECURITY.md, no tests of its TS layer. Its tail is 11 README-polish commits (6 in a
row) — the textbook "make it work, then make it look secure" anti-pattern, in contrast to
presidio's genuine hardening tail.

**Cross-cluster security verdict**
- **Built-in vs bolted-on vs absent**: presidio ships security at v0.1.0 and institutionalizes it;
  x402guard practices security as a product feature (self-hardening once); Aegis ignores it.
- Security infra signals are only real in presidio: fuzzing, tracked audits, replay/crypto
  correctness, supply-chain (Scorecard/SLSA/OIDC). "Two-person review" via CODEOWNERS on a
  single-author repo is aspirational.

---

## Cross-cluster synthesis

1. **A steep quality gradient by intended audience:**
   infrastructure/security repos (presidio, acp-validator, gateway) show real release discipline
   (seves/conventional commits/CI/CHANGELOG), while consumer hackathon repos (all A, some B) show
   solo, bursty prose-subject histories ending in README polish.
2. **Commit count is an unreliable effort proxy.** A production-shaped SDK and a ~1,500-line
   prototype both ship in 2–3 commits; a 73-commit repo is the one that *chose* small
   checkpoint commits. Volume correlates with **narrative/workflow habit**, not output.
3. **Documentation + test culture is the best predictor of "evolution".** Repos with specs, tests-
   per-commit and iterative READMEs (TravelGuard, validate, presidio have richer, more legible
   histories; repos that big-banged and never wrote tests are opaque or abandoned.
4. **Same payment-rail fingerprint across the checkbox**: nearly every Prava repo wires it early
   and dedicates a first-class module — but scope must still be verified in the tree (agent in
   `agentic_payments` turned out NOT to be Prava at all).
5. **Security is a predictor of professionalism.** The one repo with an institutionalized security
   process (presidio) is also the one with the best overall engineering hygiene; repos where
   security is absent spend their closing commits on cosmetics.

## Method note (reproducibility)

Each repo was cloned with `git clone --filter=blob:none` (fast, metadata-complete) into
`/tmp/opencode/github-study/<owner>_<repo>/`, then these artifacts were generated and analyzed:
`*.commits.txt` (hash|date|author|subject), `*.files.txt` (per-commit A/M/D paths), `*.tree.txt`
(HEAD tree), `*.authors.txt` (shortlog), `*.byMonth.txt` (monthly cadence). Four agents each
reconstructed one cluster's timeline, file/feature evolution, author diversity, and process
signals, and returned the evidence-cited findings above.