---
name: general-investigation-framework
description: Universal investigation framework for any decision, purchase, or evaluation — structured 6-layer analysis combined with a 4-quadrant persistence architecture.
version: 1.0.0
tags: [investigation, decision-making, evaluation, research, persistence, purchase-analysis]
---

# General Investigation Framework (GIF)

A universal structure applicable to any decision, purchase, or evaluation domain.

---

## Part I — The Investigation Framework

### Layer 1 — Object Definition

*What is being investigated?*

| Element | Description |
|---|---|
| **Subject** | The thing under investigation (food, clothing, device, service, claim…) |
| **Purpose** | Why the investigation is triggered (need, desire, suspicion, comparison) |
| **Scope** | Boundaries — what's in, what's out |

---

### Layer 2 — Attribute Mapping

*What properties matter for THIS subject?*

Domain-specific. Enumerate the relevant attribute categories:

- **Intrinsic attributes** — properties of the object itself (composition, material, specs, nutritional content, build quality, origin)
- **Relational attributes** — how it relates to the user (compatibility, fit, preference alignment, dietary restrictions)
- **Contextual attributes** — environment-dependent factors (season, country, climate, infrastructure like electricity price, regulations)
- **Social/Status attributes** — gender norms, cultural expectations, status signaling, occasion

> Examples (calories, skin-tone match, voltage compatibility) are all instances of these four buckets.

---

### Layer 3 — Internal Context (The Investigator)

*Who is asking, and what do they already carry?*

| Mode | Meaning | Examples |
|---|---|---|
| **Passive** | Pre-existing, unchanging, or slow-changing facts about the user | Age, weight, skin tone, body shape, gender, budget ceiling, country, existing devices |
| **Active** | Current state, preferences, constraints the user *chooses* or *feels right now* | Taste preference, urgency, style mood, health goal, risk tolerance |

---

### Layer 4 — External Context (The World)

*What's happening outside the user?*

| Mode | Meaning | Examples |
|---|---|---|
| **Passive** | Structural, slow-moving environment | Market structure, regulations, climate, cultural norms, standard pricing tiers |
| **Active** | Dynamic, adversarial, or time-sensitive forces | Scam risk, trending products, supply-chain disruptions, seller reputation shifts, seasonal sales |

This layer includes:
- **Scam / Trust investigation** — Is the source legitimate? (reviews, registration, red flags)
- **Product-type investigation** — Is this the right *category* of solution?
- **Market investigation** — Price benchmarking, alternatives, monopoly vs. competition

---

### Layer 5 — Quality & Verification

*How do you confirm what you've gathered?*

- **Origin tracing** — Where was it made / who made it / supply chain
- **Content audit** — Ingredients, materials, specs vs. claims
- **Cross-referencing** — Multiple independent sources
- **Certification / Standards check** — Regulatory marks, lab tests, compliance
- **Temporal check** — Is the information current? (reviews from 2019 vs. 2026)

---

### Layer 6 — Synthesis & Decision

*Collapse everything into action.*

1. **Weight** the attributes by personal priority (Layer 3 Active)
2. **Filter** out options that fail hard constraints (Layer 3 Passive, Layer 4 Passive)
3. **Score** remaining options across Layers 2 + 4
4. **Verify** top candidates through Layer 5
5. **Decide** + set a **review trigger** (when to re-investigate)

---

### Visual Summary

```
┌─────────────────────────────────────────────┐
│           1. OBJECT DEFINITION              │
├─────────────────────────────────────────────┤
│           2. ATTRIBUTE MAPPING              │
│   Intrinsic │ Relational │ Contextual │Social│
├──────────────────┬──────────────────────────┤
│  3. INTERNAL     │   4. EXTERNAL            │
│  Passive/Active  │   Passive/Active         │
│  (User)          │   (World/Market/Scam)    │
├──────────────────┴──────────────────────────┤
│        5. QUALITY & VERIFICATION            │
├─────────────────────────────────────────────┤
│        6. SYNTHESIS & DECISION              │
└─────────────────────────────────────────────┘
```

**Core insight:** Every investigation is the intersection of a domain-specific attribute set (Layer 2) with a universal context structure (Layers 3–4), validated by a verification pass (Layer 5). The domain changes; the skeleton doesn't.

---

## Part II — Persistence Architecture

### Core Principle

| Quadrant | Nature | Storage Treatment |
|---|---|---|
| Internal Passive | Personal facts | **Stored as DATA** (you own it) |
| External Passive | Structural world knowledge | **Stored as DATASET SOURCES** (you reference it) |
| Internal Active | Current state / intent | **NOT persisted** — session-only |
| External Active | Live threats / dynamics | **NOT persisted** — fetched, used, discarded |

**The asymmetry is deliberate:**
- You **are** your internal passive. It's small, personal, stable → store the values.
- The external passive world is **enormous and not yours**. You can't store it. You store *where to look* and *how to query it*.
- Active layers are **events, not states**. Storing them would make them stale and misleading.

---

### 1. Internal Passive — Personal Database

Persistent records. One row per user (or per entity being profiled).

```sql
CREATE TABLE internal_passive_profile (
  user_id            UUID PRIMARY KEY,
  -- BIOLOGICAL --
  age                INT,
  weight_kg          DECIMAL,
  height_cm          DECIMAL,
  skin_tone          TEXT,             -- ENUM / CODE
  sex                TEXT,
  health_conditions  JSONB,            -- allergies, diabetes, etc.
  -- GEOGRAPHIC / CULTURAL --
  country            VARCHAR,
  region             VARCHAR,
  climate_zone       VARCHAR,
  culture_context    VARCHAR,
  -- INFRASTRUCTURAL --
  voltage_standard   VARCHAR,          -- 110V / 220V
  plug_type          VARCHAR,
  internet_type      VARCHAR,
  -- SOCIO-ECONOMIC --
  gender             VARCHAR,
  status_tier        VARCHAR,          -- student, professional, etc.
  salary_annual      DECIMAL,          -- persistent income fact (life-event updated)
  -- DEVICE / WARDROBE / PANTRY --
  owned_devices      JSONB,            -- existing ecosystem
  body_measurements  JSONB,            -- for clothing fit
  dietary_identity   VARCHAR           -- vegan, halal, kosher…
);
```

**Rules:**
- Updated only on explicit life-event triggers (birthday, move, new diagnosis, new device purchase, salary change).
- Never inferred silently. User confirms changes.
- This is the **filter layer** — it eliminates options before scoring even begins.
- ⚠️ **Only persistent facts belong here.** A budget for a *single purchase* ("I'll spend max $120 this time") is Internal **Active** — session-only, never persisted. Only recurring structural facts (salary, income band) are Passive.

---

---

### 2. External Passive — Dataset Source Registry

You do **not** store the world. You store a **catalog of where the world's structural data lives**, how to access it, and how trustworthy it is.

```sql
CREATE TABLE external_passive_sources (
  source_id         UUID PRIMARY KEY,
  -- IDENTITY --
  name              VARCHAR,           -- "USDA FoodData Central"
  domain            VARCHAR,           -- nutrition, electronics, textiles…
  jurisdiction      VARCHAR,           -- which country/region it covers
  -- ACCESS --
  endpoint_url      VARCHAR,
  api_type          TEXT,              -- REST, SPARQL, CSV download, manual
  auth_required     BOOLEAN,
  cost              VARCHAR,           -- free / freemium / paid
  query_template    TEXT,              -- parameterized query skeleton
  -- TRUST --
  authority_tier    TEXT,              -- gov, academic, industry, crowd
  update_frequency  VARCHAR,           -- daily, quarterly, static
  last_verified     DATE,              -- when YOU last confirmed it's alive
  reliability_notes TEXT,
  -- COVERAGE --
  attribute_tags    JSONB,             -- ["calories","origin","certification"]
  maps_to_layer2    JSONB              -- which attribute categories it serves
);
```

**Example seed records:**

| name | domain | authority | covers |
|---|---|---|---|
| USDA FoodData Central | nutrition | gov | calories, macros, micronutrients |
| EU EPREL registry | electronics | gov | energy class, wattage, compliance |
| Open Food Facts | food products | crowd | ingredients, additives, origin |
| ISO standards catalog | cross-domain | academic | quality certifications |
| National climate normals | geography | gov | season, temperature bands |
| Company registration DB | trust/scam | gov | legal entity status |

**Rules:**
- You store the **pointer + metadata**, not the dataset itself.
- Periodic health-check: is the source still live? Still authoritative?
- Multiple sources per attribute → cross-referencing is built in.

---

### 3. Internal Active — Session State (EPHEMERAL)

Lives only for the duration of one investigation session. **Never written to disk / DB.**

```js
// In-memory, session-only
{
  session_id: "...",               // in-memory
  // CURRENT INTENT --
  goal: "find a winter jacket",
  urgency: "HIGH / MEDIUM / LOW",
  mood_preference: "want something bold",
  risk_appetite: "willing to try unknown brand",
  // CURRENT CONSTRAINTS --
  time_budget: "need it by Friday",
  money_budget_now: "$120 max this time",   // PER-PURCHASE budget — Active, never persisted
  // WORKING MEMORY --
  shortlist: ["item_a", "item_b", "item_c"],
  comparison_matrix: {},
  questions_open: ["is this seller legit?"]
}
```

**Rules:**
- Destroyed on session end.
- If something here *should* persist (e.g., user discovers a new allergy), it gets **promoted** to Internal Passive via explicit confirmation.
- Never auto-promoted.
- A **single-purchase budget** stays Active (use `save_session_note` if it must survive this session). Only recurring structural income (salary) gets promoted to Passive.

---

### 4. External Active — Live Fetch (EPHEMERAL)

Pulled in real time, used for the current decision, **discarded after**.

```
-- LIVE QUERIES --
current_price          fetched from market API
scam_alert_check       queried against fraud databases / forums
seller_rating_now      pulled from platform
trending_signal        current search/social trend
stock_availability     real-time inventory
exchange_rate          if cross-border

-- ADVERSARIAL SCAN --
red_flag_check         "is this domain < 30 days old?"
review_velocity        "sudden spike of 5-star reviews this week?"
complaint_burst        "BBB / trustpilot complaints in last 7 days?"
```

**Rules:**
- Fetched via the External Passive source registry (Layer 2 tells you *where*; Layer 4 goes *get it*).
- Cached only for the session TTL. Never persisted as "truth."
- If a scam pattern is detected and confirmed, it may trigger an **alert** — but the alert is an action, not a stored dataset.

---

### Data Flow Diagram

```
                    ┌──────────────────────┐
                    │   INVESTIGATION      │
                    │   SESSION (Active)   │
                    └──────┬───────────────┘
                           │
              reads        │        queries
         ┌─────────────────┼─────────────────┐
         ▼                 │                 ▼
┌─────────────────┐        │      ┌─────────────────────┐
│ INTERNAL PASSIVE│        │      │ EXTERNAL PASSIVE     │
│ (Database)      │        │      │ (Source Registry)    │
│                 │        │      │                      │
│ age, weight,    │        │      │ "go to USDA"         │
│ skin, country,  │        │      │ "go to EPREL"        │
│ devices, budget │        │      │ "go to company reg"  │
│                 │        │      └──────────┬───────────┘
│ YOU store       │        │                 │
│ the VALUES      │        │                 │ resolves to
└─────────────────┘        │                 ▼
                           │      ┌─────────────────────┐
                           │      │ EXTERNAL ACTIVE      │
                           │      │ (Live Fetch)         │
                           │      │                      │
                           │      │ price NOW            │
                           │      │ scam check NOW       │
                           │      │ stock NOW            │
                           │      │                      │
                           │      │ DISCARDED after use  │
                           │      └─────────────────────┘
                           │
                           ▼
                    ┌──────────────────────┐
                    │   SYNTHESIS /        │
                    │   DECISION           │
                    └──────────────────────┘
```

---

### Promotion / Demotion Rules

| Event | Action |
|---|---|
| User confirms a permanent trait change | Internal Active → **promote** → Internal Passive |
| A source dies or loses authority | External Passive source record → **flag / replace** |
| A live scam is confirmed | External Active → triggers **alert action**, not storage |
| User's session preference repeats 3+ times | System may **suggest** promotion to Passive (user confirms) |
| External Active data needed again | Re-fetch from source. Do **not** cache as truth. |

---

## Key Architectural Insight

> **Internal is owned data, External is referenced knowledge, Active is lived experience.** You store what you are. You bookmark what the world is. You let the present moment pass through without hoarding it.

---

## Workflow: Running an Investigation

1. **Instantiate** a session (Layer 3 Active + Layer 4 Active = ephemeral state)
2. **Load** the profile (Layer 3 Passive → from `internal_passive_profile` DB)
3. **Resolve** source registry (Layer 4 Passive → from `external_passive_sources` DB)
4. **Map** attributes for the domain (Layer 2, using `maps_to_layer2` tags)
5. **Fetch** live data via registry pointers (Layer 4 Active → discard after)
6. **Verify** via Layer 5 (cross-reference ≥2 sources per attribute)
7. **Synthesize** (Layer 6): filter → weight → score → decide
8. **Persist only** what belongs in Passive layers (with user confirmation)
9. **Set review trigger** for re-investigation
