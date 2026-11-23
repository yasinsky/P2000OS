# Time, change and context in the PMM OS pipeline: proposal

Status: proposal for review. Nothing here is built.

## Problem

The review queue shows pairs like "offers a resources hub **with**" vs "is a resources hub **offering**" as "Possible repeat of a signal you have" at 95% confidence. This is a proofread, not news. It costs review time and AI spend and tells the user nothing.

The pipeline knows when a page's bytes changed. It does not know whether the change matters, what in the knowledge base it relates to, how it fits a company's rhythm, or how it compares with other players and with the user's own company.

## What exists today

Line references are to this branch at the time of writing.

### Change detection

- **Page level.** `performSourceScan` (`lib/competitive-intelligence/service.ts:1934`) compares a hash of the normalized text. Any difference stores version N+1 with `previous_evidence_id`. Nothing compares the words of N with N-1.
- **Line level.** `extraction-delta.ts` skips spans already in `ci_extraction_ledger`. An edited line is new text, so it goes back to the model.
- **Block level.** `diffBlocks` (`page-structure.ts:581`) returns added, removed, edited and unchanged blocks using simhash (`simhashDistance`, line 149). Nothing calls it: it is only defined (migration 0047, shadow mode).
- **Signal repeats.**
  - An exact normalized match of an accepted signal links automatically as an occurrence (`signal-extraction.ts:426`).
  - A match the model proposes through `matchesSignalId` (prompt at line 194, validated at 449) always goes to review. This is the screenshot.
  - The 95% is the model's own confidence in the claim (0 to 100, High at 80 or more). It is not a similarity measure.
  - `diffWords` (`lib/text-diff.ts:9`) only highlights words on screen. It decides nothing.
- **Events.** `claim-key.ts` labels a claim new, repeat (dropped) or update (kept and linked), with a 90 day update window. Right idea, events only.
- **Materiality.** Only dossier versions have a "no material change" check (`dossier-composition.ts`, `ci_dossiers.no_material_change`).

### Time

- `published_at` vs `retrieved_at` on `ci_evidence`; background scans write `published_at = null`, backfill takes it from feeds and sitemaps.
- `recencyScore` (`ranking.ts:61`): 100 up to 7 days, down to 5 after a year, weight 0.1.
- Dossier staleness windows: 365 days (base) and 90 days (change).
- Publishing cadence is measured for **regulators only**: `automaticIntervalDays` (`regulator-schedule.ts:30`), the median gap between update days, clamped to 1 to 14 days.
- Competitor sources use a fixed `cadence_hours` (default 168).
- Signals have no first-seen or last-seen date. `time_context` is free text.

### Context

- Signals relate only to role, persona, segment, geography, time_context, buying_stage, taxonomy_term and event (`ci_signal_relations`). There is no link to a product, partnership or regulation.
- Three existing prompts answer parts of "who is it for / what does it mean / how does it compare": the page card (`reader`, `purpose`, `takeaway`), `feature-relevance.ts` (direct, background or noise against the user's product) and `gap-check.ts`. None is attached to a change.
- The user's own company is `ci_companies.is_self`, so comparison is possible in principle.

### Trust

- Admiralty-style grades (`grades.ts`), `grade_override`, `is_official_source`, `monitoring_state`.
- Grades are treatment hints. Ranking does not use them as weights, and there is no tier based on independent corroboration.

## Market scan

Sources: vendor pages only, so claims are self-reported.

| | Noise filtering | Significance | Entity linking | Trust |
|---|---|---|---|---|
| Industry Lens (industry-lens.com/features) | Full-page capture with diff; captures validated before a briefing (a missing item is not a removal) | Four scores, 1 to 5, each with a written reason | Move type tags (pricing, positioning, product, partnerships, personnel, legal); no explicit link to products or personas seen | Confirmed (2 independent sources), Emerging (1), Unverified (not sent); user adds sources but sets no weights |
| Visualping | User writes what matters; AI flags against it | Importance flag | None | None described |
| Crayon, Kompyte | "AI importance score" | Opaque score | None described | None described |

Industry Lens also exposes a per-company last-checked view and a weekly briefing. Their own pages disagree on whether single-source insights ship; check their methodology page before copying the tiers.

None of them links a change to the user's own knowledge base, or analyses cadence and lead/lag between companies. PMM OS already holds products, personas, regulations and the user's company, so that is where it can differ.

## Proposal

Four layers, in build order.

### Layer 1: materiality gate (no AI cost)

1. **Classify page changes between versions.** In `performSourceScan`, run `diffBlocks` between versions N-1 and N and classify each changed block:
   - **cosmetic**: only function words, inflections, punctuation or casing differ (simhash distance within threshold);
   - **substantive**: numbers, prices, dates, proper nouns, product/partner/regulation names, negations or taxonomy terms added or removed;
   - **structural**: a block added or removed.
   Store in `ci_evidence_changes` (evidence id, previous id, materiality, counts, changed block ids). Only substantive and structural blocks go on to `selectDelta` and extraction.
2. **Classify rewordings in the review queue.** New `wordingMateriality(a, b)` in `lib/text-diff.ts`, built on `diffWords`: `same | reworded | changed`, by checking the differing tokens against meaning tokens (numbers, capitalised names, taxonomy and entity terms, negations) after dropping stopwords and verb inflections. When the model proposes `matchesSignalId` and the verdict is `reworded`, take the exact-match path at `signal-extraction.ts:426`: record an occurrence, no review. Only `changed` reaches a reviewer, with the moved tokens shown.
3. **Keep revisions as metadata.** A substantive edit to an already published page is kept as a revision. Quietly changing a number can matter.

Spike result (scratch script, not committed): the screenshot pair removes `offers`, `with` and adds `is`, `offering`, with no meaning tokens, so it classifies as `reworded`. `$49` to `$59` and adding `and SAP` classify as `changed`. The spike's stopword list was hand-picked, so the real list needs a labelled sample from production before the threshold is trusted.

### Layer 2: time as a first-class dimension

1. **Separate the clocks.** Event time, publication time and observation time are stored apart. Add `first_seen_at`, `last_seen_at`, `withdrawn_at` to signals, derived from occurrences and source checks. A claim that disappears from a page is itself a signal (a dropped message). This gives an as-of view and claim age ("their main proof is a two-year-old case study").
2. **Structured relative time.** Resolve `time_context` and phrases like "last quarter" into `interval_start`, `interval_end`, `precision`, anchored to `published_at`.
3. **Competitor cadence.** Generalize `automaticIntervalDays` into a per-company, per-section baseline (blog, release notes, newsroom, careers): median gap and 90th percentile gap. Flag a **burst** (more items than the baseline predicts) and a **silence** (gap beyond the 90th percentile). Feed the baseline into `cadence_hours` so scanning adapts and spend drops.
4. **Distance between changes.** Time between linked events (the `claim-key` update relation), and lead/lag between companies on the same entity or topic: who moved first, and how far the user's company is behind.

### Layer 3: context, or what each change connects to

1. **Entity links.** New `ci_entity_links`: subject (signal, event or change) to entity (product, partner, persona, regulation, topic), with source (rule, ai, user) and confidence. Products come from `company-products.ts` plus overrides, partners from `relationships_json`. A rule pass matches known names first; the model is given candidate entity ids (same pattern as the 40 accepted signals) and invented ids are dropped.
2. **Change brief** for each substantive change or new item: for whom (persona or segment from links and the page card's `reader`), what it means (move type plus `takeaway`), how it compares (same entity or topic across competitors and the user's company, since when, lead or lag). Reuse `page-card-ai`, `feature-relevance` and `gap-check` before adding prompts.
3. **Movement view** in Context beside Timeline: company by move type, persona or regulation, per time window.

### Layer 4: trust in the sources the user chose

- User choices (`grade_override`, enabling a source, adding their own) are the strongest input. Grades become real weights in ranking.
- Corroboration tiers: **Confirmed** (at least two independent sources; `duplicate_of_id` and pages on the same company's own domain do not count), **Self-claim** (only the company's own media), **Single source**. Shown on briefs and in the Movement view.

## Data model and rollout

- New tables: `ci_evidence_changes` (Layer 1), `ci_entity_links` (Layer 3). New columns on `ci_signals`: `first_seen_at`, `last_seen_at`, `withdrawn_at`, interval fields (Layer 2).
- Migrations continue after `0053_knowledge_item_removal.sql`. Check the next free number at build time, since other branches may take it.
- Each layer ships behind a kill switch, following `EVENT_DELTA_EXTRACTION`. Layer 1 starts in shadow mode: classify and log, change nothing, compare against reviewer decisions, then enable.

## Success measures

- Share of review items absorbed as rewordings, and the reviewer-reversal rate on them (target near zero).
- AI calls and spend saved by the materiality gate.
- Share of signals with an entity link.
- Reviewer time per set.

## Recommended first build

Layer 1. It is small, lowers cost and fixes the screenshot. Files: `lib/text-diff.ts`, `lib/competitive-intelligence/signal-extraction.ts`, `service.ts` (`performSourceScan`), `extraction-delta.ts`, `page-structure.ts`, plus a migration for `ci_evidence_changes`.

## Open questions

- How many past candidates with `matches_signal_id` were accepted as "same" without edits? That sizes Layer 1 and sets the threshold. Not queried yet.
- Is a revised number on an old post worth an alert, or only a log entry?
- Do independent sources need an explicit publisher-to-company map, or is domain enough?
