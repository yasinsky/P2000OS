# Signals, buying-stage classification & confidence loop — PRD & implementation prompt

Status: proposed. Source: "Clarification on use of words" + "Data problems" sections of the market-dossier draft; resolves the `(to AI - refine and continue the cycle stages)` instruction. Decisions D1, D2, D7 resolved 2026-10-19 (see framework).

## Problem

Evidence and knowledge items exist, but the draft's central concept — the **signal**, a statement made meaningful by its context links (role, segment, geography, time, buying stage) — has no first-class representation. Without it: the same claim repeated across ten pages looks like ten facts instead of one corroborated signal; nothing records *which stage of the buying cycle* a piece of content targets; and user corrections don't systematically improve confidence.

## Goal

1. A **signal layer**: statements with typed context relations and corroboration counts.
2. **Buying-stage classification** as a second dimension on evidence/signals (8-stage lifecycle below).
3. **Noise handling**: repetition collapses into corroboration; insignificance stays below the ranking threshold.
4. A **confidence feedback loop**: structured, versioned, bounded — per the existing learning-loop design.

## Non-goals

- Semantic near-duplicate detection across arbitrary content (separate planned extension; this PRD only collapses *same-claim* repetition at the signal level).
- Any uncontrolled self-modification or training on raw evidence/comments.
- Replacing the topical taxonomy — stage is orthogonal to topic.

## Functional requirements

### Signal entity

- `ci_signals`: statement text (concise, declarative), company, claim type (`1` verifiable fact / `2` self-description / `3` third-party experience / `4` opinion — per D1 grading), confidence, state (`proposed`/`accepted`/`edited`/`rejected`), and typed context relations in `ci_signal_relations`: `role` (CFO, CTO…), `persona` (link to Personas module IDs where matched), `segment`, `geography`, `time_context`, `buying_stage`, `taxonomy_term`, `event`.
- Every signal cites ≥1 evidence span (ID + exact excerpt, deterministically validated). **Corroboration**: when extraction yields a statement semantically matching an existing accepted signal for the same company (match proposed by AI, confirmed deterministically by reviewer or exact-normalized match), add an occurrence link instead of a new signal; occurrence count raises the evidence-quality component boundedly.
- Signals generalize knowledge candidates: knowledge items remain profile-ish durable facts; signals carry contextual market statements. Extraction proposes both from the same run; shared review queue.

### Buying-stage dimension

Controlled 8-stage lifecycle (pre-sale per Gartner's six B2B buying jobs; post-sale added for AM/CS consumers):

1. `problem_identification` — pain named, no solutions
2. `solution_exploration` — category/approach framing
3. `requirements_building` — criteria, checklists, RFP language
4. `supplier_selection` — comparisons, "vs"/"alternatives", ROI cases
5. `validation_consensus` — security/compliance, references, analyst badges
6. `purchase_onboarding` — pricing, implementation, migration
7. `adoption_use` — support articles, tutorials, release notes
8. `renewal_expansion` — upsell announcements, success stories

- Deterministic prior: path/title/pattern rules per stage (like source-class patterns), then AI classification with citation; disagreement lowers confidence. User correction uses the existing taxonomy-correction mechanism and is retained in `ci_feedback`.
- Aggregate view per company: stage-coverage distribution ("where they fight in the funnel") — a dossier/Context input.

### Sufficiency gates

- A shared `readiness` service: named prerequisites per artifact section (counts by source class, claim type, recency window per D2). Already proven by the brief Phase 0 gate — generalize it so dossier, timeline Trends, and positioning axes declare prerequisites declaratively and report missing items in one format.

### Confidence feedback loop

- Every human decision (signal accept/edit/reject, stage correction, grade override, discovery-candidate ignore) writes a structured feedback event: entity, decision, optional reason, pipeline/policy/ranking versions.
- Aggregation job (on-demand, like remediation scripts) rolls up by pattern: source class, host, claim type, stage, provider/model. Output: a reviewable **policy-change proposal** report (e.g., "stage prior for /pricing pages wrong in 7/9 corrections → adjust rule"), applied only as a versioned deterministic policy change or router feedback. Confidence adjustments remain bounded components in ranking policy (new policy version when weights change).
- Evidence lifecycle (D7 decided): after a signal/profile update is applied, mark contributing evidence workflow state `processed` with links to what it produced — satisfies the "archive after use, still linked" user story without new vocabulary.

## Acceptance criteria

1. An extracted signal always resolves to exact stored excerpts; invented context relations (unknown roles/stages/terms) are rejected deterministically.
2. The same pricing claim on five pages yields one accepted signal with five occurrence links, not five signals.
3. Stage classification stores both the deterministic prior and the AI result; corrections update neither evidence nor history, only state + feedback.
4. Ranking with corroboration uses a new versioned ranking policy; historical insights keep their old policy version.
5. The aggregation report proposes policy changes but changes nothing by itself.
6. No eligible model → deterministic priors still classify stages; signal extraction records honest unresolved.

## Implementation prompt

> Implement the signal layer, buying-stage classification, and confidence feedback loop per this PRD in Competitive Intelligence. Hard constraints: immutable evidence; controlled vocabularies seeded by migration (stages, claim types, relation types); all AI via `getServerAiRouter()` with structured output and deterministic validation of every evidence ID, excerpt, stage, and relation; corrections through the existing feedback mechanism with policy versions; bounded confidence effects only through a new versioned ranking policy; no implicit training. Build order: (1) stage vocabulary + deterministic priors on evidence, (2) `ci_signals`/`ci_signal_relations` + extraction into the shared review queue, (3) corroboration linking, (4) generalized readiness service refactoring the brief gate, (5) feedback aggregation report. Test excerpt validation, corroboration vs duplication, stage correction history, policy-version pinning, and the no-model degradation path.
