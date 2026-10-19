# Company Dossier — PRD & implementation prompt

Status: proposed. Depends on: existing Competitive Intelligence module; `market-dossier-framework.md` (vocabulary, grading, windows). Decisions D1, D2, D7 resolved 2026-10-19 (see framework); D8 remains open — v1 ships audience tags only, no role views.

## Problem

PMM OS generates *change-oriented* artifacts (insights, briefs: "what changed, why it matters") but has no *base-knowledge* artifact: a stable, versioned answer to "who is this company, what is their product, how does it actually work, and where do we learn about them". That knowledge currently lives in people's heads and ad-hoc searches. When Sales, AM, or Support ask a baseline question, there is nothing to hand them, and every new competitive content piece restarts source hunting.

## Goal

One versioned **Dossier** per portfolio company that:

1. summarizes base knowledge about the company and its product, including how the product works;
2. maintains a **source register** — the validated, graded list of meaningful sources for future competitive reference;
3. states its own freshness and gaps honestly (sections render only when evidence prerequisites are met).

## Non-goals

- Battlecards (separate planned module) and any CRM integration.
- Automatic distribution to other tools.
- Role-specific rendered views (D8 open: role views undecided; v1 tags sections by audience only).
- Replacing briefs — briefs stay the "what changed" artifact; the dossier is the "what is" artifact and links to the latest brief.

## Users

Primary: the PMM (author/reviewer). Secondary readers: Product, Sales, AM/CS, Support — reflected as audience tags on sections, not separate views yet.

## Functional requirements

### Dossier document

- Route: `/competitive-intelligence/companies/:companyId/dossier` plus a dossiers index.
- Versioned Markdown artifact composed like briefs (view, copy, download), rebuilt on demand, never auto-published silently. Each version stores composition inputs: evidence IDs, knowledge item IDs, signal/insight IDs, generation versions.
- Sections (each with audience tags and a deterministic readiness gate; an unready section renders as an explicit gap list, never as thin prose):
  1. **Company snapshot** — profile fields + accepted knowledge items (exists today; reuse).
  2. **What they promise** — positioning, mission, target personas; sourced only from claim-type `2` signals (self-description), labeled as such.
  3. **Product & capabilities** — what the product is; capability list with citations.
  4. **How the product works** — mechanism knowledge from documentation/support/tutorial sources (reliability `B/C`, claim-type `1/3`). Gate: ≥2 distinct evidence items from `product documentation` or support-site source classes.
  5. **Market presence** — spokespeople, events attended/sponsored/keynoted, media reactions.
  6. **What's changing now** — last-90-days events and top-ranked recent insights (links into timeline and briefs).
  7. **Source register** — see below.
  8. **Open gaps** — auto-generated: unmet gates, unanswered guiding questions, sources marked needs-adapter/manual.
- Freshness header: last composition date, per-section newest-evidence date, stale badge when a section's newest evidence is older than its window (D2 decided: 12 months base, 90 days for section 6).

### Source register

- Per company: every configured source plus discovered-but-not-monitored candidates from scan manifests, each with: source class, reliability grade (D1 decided: deterministic default per class, manual override), monitoring state (`monitored` / `collect-once` / `ignored` / `needs manual access` / `blocked`), last successful check, and a free-text "why this source matters" note (the CtrlPrint office-locations user story: context captured next to the source).
- Register entries link to the evidence they produced. This is the durable "meaningful sources for future reference" output.

### Composition rules

- Dossier composition is a request-owned operation in the existing `ci_operations` ledger with the standard states.
- AI is used only for section prose synthesis over already-accepted material (knowledge items, signals, insights); every synthesized sentence group cites IDs, validated deterministically like analyses. No new facts may enter via composition.
- If no eligible model is configured, compose a deterministic dossier: structured lists without narrative prose, honestly labeled.

## Data model (additive)

- `ci_dossiers` (versioned, append-only like briefs) + `ci_dossier_sections` (section key, audience tags, readiness verdict, gap list) + `ci_dossier_evidence` (exact citation set).
- Source register largely projects existing `ci_sources` + manifest rows; add `reliability_grade`, `register_note` columns (or a small `ci_source_register` table if sources must stay untouched).

## Acceptance criteria

1. A company with only a homepage scanned produces a dossier that renders the snapshot and shows every other section as an explicit gap list — no fabricated prose.
2. "How the product works" renders only when the documentation-class evidence gate passes.
3. Every sentence group in a rendered dossier resolves to stored evidence/knowledge IDs; a validation pass over a composed dossier finds zero uncited claims.
4. Source register shows a grade and monitoring state for 100% of configured sources; overriding a grade is recorded as feedback.
5. Recomposing with no new accepted material yields a new version marked "no material change".
6. Archived companies: dossier remains readable, labeled archived, never recomposed.

## Implementation prompt

> Build the Company Dossier feature in the Competitive Intelligence module exactly per this PRD. Constraints you must respect: evidence is immutable (no UPDATE/DELETE on `ci_evidence`); all AI work goes through `getServerAiRouter()` with module ID `competitor-intelligence`, structured output, and deterministic post-validation of every evidence ID and excerpt; every long task is a durable request-owned operation in `ci_operations`; unresolved AI routing produces an honest `unresolved` state, never sample output; migrations are additive and forward-only; follow the existing repository-boundary, test, lint, and build conventions (`npm run db:local:setup && npm test && npm run lint && npm run build`). Start with the deterministic no-AI composition path and the source register, then add synthesized prose. Write unit tests for readiness gates, citation validation, grade overrides, and archived-company behavior before UI polish.
