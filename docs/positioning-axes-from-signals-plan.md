# Positioning axes from signals — functional description and implementation scenario

For current delivery/rollout status across the app, see the [A01-A14 summary](ui-ux-implementation-summary-2026-10-26.md). Original "Today" and scenario sections below describe the design baseline; the A10 update takes precedence where they differ.

**A10 implementation update (2026-10-26):** map meaning now uses confirmed workspace-wide reset, not retained axis-pair snapshots. Changing axes atomically clears placements and invalidates pending suggestions; returning to an old pair does not restore them. Manual labels disable rubric scoring. Assessment, topic candidates, generation and review follow displayed company scope, while axis selection remains workspace-wide. Numeric controls support pointer-free placement/adjustment and failed saves retain the persisted view. Migration `0036_positioning_revision.sql` adds revision guards against late writes; exact pending IDs and current Signal/rubric fingerprints protect review. See [A10 validation](./ui-ux-audit-2026-10-26.md#a10-validation-and-behavior).

Status: implemented on `claude/multi-company-timeline-context-825a21` (decisions recorded in section 5). Source: framework D3, `docs/market-dossier-framework.md`; deferral recorded in `docs/market-dossier-implementation-plan.md` (sections 1 and 9). Readiness declaration `AXIS_CANDIDATE_READINESS` already exists in `lib/competitive-intelligence/readiness.ts`.

## 1. Today

Context → Overview has a positioning map: two free-text axis labels (`ci_positioning_axes`) and one dot per company placed by hand (`ci_positioning_placements`, x/y 0-100). Nothing is suggested or scored.

## 2. Functional description

**Axes.** The map offers three kinds of axis, each chosen by the user:
1. Defaults: *Breadth of offering* (point solution ↔ platform) and *Target buyer weight* (SMB/self-serve ↔ enterprise/sales-led). *Delivery model* (self-serve ↔ service-wrapped) is optional.
2. Suggested: topics where at least 3 companies have accepted signals **and** the companies differ (spread rule in D1 below). Each suggestion shows its supporting counts ("7 companies, 41 signals, 2 to 14 per company").
3. Manual: the current free-text labels, unchanged.
Price is not offered as an axis (D2: out of scope).

**Scoring.** "Suggest positions" asks the model to place each company on the two chosen axes from that company's accepted signals only. Every suggestion carries a 0-100 score, a one-sentence rationale and the signal IDs it rests on, validated so that each ID is an accepted signal of that company. A company with fewer than the minimum signals for an axis is shown as *Not enough evidence* with the count, never guessed.

**Review.** Suggestions render as hollow dots with a confidence word. A reviewer accepts (becomes a normal placement), nudges (becomes a manual placement with the suggestion kept in history) or rejects with an optional reason. A manual placement is never overwritten by a later run. Hovering a dot lists the cited signals, each with its claim type, so a self-description (type 2) is visibly a promise, not a fact.

**Honesty rules.** No eligible model: manual map still works and the panel says why nothing was suggested. Signals changed since a suggestion: it is marked *Stale* and kept until re-run. Accepted and rejected decisions write feedback events with policy versions, so the existing aggregation report can show which axes or companies are corrected most.

## 3. Implementation scenario

1. **Migration 0034.** `ci_positioning_axis_defs` (slug, label, low label, high label, kind `default|candidate|manual`, rubric version; defaults seeded) and `ci_positioning_proposals` (id, axis slug, company id, score, confidence, rationale, cited signal ids JSON, state `proposed|accepted|adjusted|rejected|stale`, provider, model, schema/policy version, operation id, created/reviewed). Existing tables stay; accepted proposals write to `ci_positioning_placements`.
2. **`axis-candidates.ts`** (deterministic): reads accepted signals with their `taxonomy_term` relations, applies the spread rule, returns candidates with counts. Uses `AXIS_CANDIDATE_READINESS` for the gate and its gap messages.
3. **`positioning-scoring.ts`**: one structured task through `getServerAiRouter()` (`research_synthesis`), input = one company's accepted signals (IDs, statements, claim types, relations) plus the axis rubric; output schema `ci_positioning_scores_v1`. Validation rejects unknown/foreign signal IDs, scores outside 0-100, fewer than 2 citations, and scores on axes not in the request. Operation recorded as `positioning_scoring`.
4. **Pricing-comparability check** (deterministic, D2): per company, true when an accepted claim-type-1 signal tagged with the pricing topic exists and its evidence is from a public page.
5. **API:** `GET/PUT /api/v1/competitive-intelligence/positioning/axes`, `POST …/positioning/suggest`, `POST …/positioning/proposals/:id/decision`.
6. **UI:** axis picker (defaults, suggestions with counts, manual) above the map; suggested dots, side panel with rationale and cited signals; "Suggest positions" button with an honest unresolved state.
7. **Tests:** spread rule with fixtures (differ vs identical), citation validation, manual placement never overwritten, stale marking, price-axis 70% gate, no-model path, feedback written on decision.
8. **Release notes** entry; migration applied to production before deploy (same process as 0020-0033).

## 4. Out of scope here

Positioning over time (map snapshots tied to the timeline), per-persona maps, more than two simultaneous axes.

## 5. Decisions (resolved 2026-10-21)

| # | Decision |
| --- | --- |
| D1 | "Differ" = highest minus lowest per-company share of signals on the topic is at least 0.25, with at least 3 companies at 2+ signals each on the topic. Constants in `positioning.ts`, versioned with the positioning policy. |
| D2 | Price is out of scope as an axis. The 70% rule is not built; the `pricing` topic is excluded from suggested axes. |
| D3 | Self-descriptions (type 2) and third-party experience (type 3) both feed scoring and are shown separately; facts (1) and opinions (4) do not. |
| D4 | A company needs 3 such signals before it is scored; topic axes also need 2 on the topic. Otherwise "Not enough evidence" with the count. |
| D5 | Default axes and their 0/25/50/75/100 rubric anchors are seeded by migration 0034 (`positioning-rubric-1.0.0`) for you to edit in a later migration, which bumps the rubric version. |
| D6 | Manual "Suggest positions" button only. A per-scan option waits for Cost Lab figures. |
| D7 | Self is scored like any competitor. |
| D8 | An adjusted suggestion keeps its original score and reason (`state = adjusted`); the person's point is the placement. |
