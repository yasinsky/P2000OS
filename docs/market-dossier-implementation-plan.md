# Market dossier: technical implementation plan

Status: original plan, 2026-10-19. Turns the four PRD-prompts and `market-dossier-framework.md` into one coherent build across the existing rail shell. The "existing/planned" distinctions below are a snapshot of that date, not today's delivery status.

**Superseding implementation decisions (26 October):** see the [A01-A14 delivery summary](ui-ux-implementation-summary-2026-10-26.md). Regulators now belongs in Dataset; aggregate market-dossier export is removed, not renamed. Source-backed events require review; positioning includes scoped suggestions and confirmed workspace-wide reset. The original plan below remains design history, not an instruction to reintroduce retired surfaces.

Inputs:

- `market-dossier-framework.md` (vocabulary, grades, windows, decisions D1 to D9)
- `company-dossier-prd-prompt.md` (A)
- `context-evolution-timeline-prd-prompt.md` (B)
- `onboarding-own-company-first-prd-prompt.md` (C)
- `signals-stage-and-confidence-prd-prompt.md` (D)

## 1. Ground truth: what already exists, and how the PRD terms map onto it

The PRDs were written against the module's data model but before some of the rail-shell work landed. Several things they ask for already exist under another name. The plan reuses them rather than adding parallel concepts.

| PRD term | Existing thing | Decision |
| --- | --- | --- |
| `is_own_company` (C) | `ci_companies.is_self` (migration 0020, one at most), `SelfPrompt`, "Self"/"You" copy, `scope=others` | Reuse. "Own company" in onboarding copy is the Self company. No new column. |
| entity `kind: company \| regulator` (B, D4) | `ci_companies.category: competitor \| industry_governance`, Regulators view, `ci_regulator_settings`, restricted `AddSourceForm` for governance | Reuse `category`. No `kind` column. Regulator cap of 5 (D5) is added to `enforceActiveOrganisationLimit`. |
| source classes checklist (C) | `CI_SOURCE_CLASSES` (13 classes), `ci_scan_manifest.decision` (`monitor`, `collect_once`, `ignore`, `needs_manual_access`), `access_mode`, `data_sources_json` chips | Reuse. The checklist is a projection of manifest rows per source class. Missing classes from the PRD (review sites, support site) are added to the controlled list. |
| readiness gate (A, D) | `brief-readiness.ts` (Phase 0 gate: distinct evidence, recency, insights, official source) | Generalise into `readiness.ts`; the brief gate becomes one declaration. |
| review queue (B, D) | `companyProfileReviewQueue` groups scans and proposals; `CompanyProfileReviewQueue` renders Accept / Edit / Reject / Apply | Add group kinds `event` and `signal`. One queue on the company page. |
| evidence `processed` (D7) | `ci_evidence_workflow_state` (reviewed, profile linked, regulator triage) | Add `processed_at` and a product-link table. |
| feedback events (D) | `ci_feedback` (entity, outcome, helpful, comment) | Add structured columns: decision, reason, policy versions, pattern. |
| Timeline (B) | `TimelineCard` on Context: last 8 evidence items by date; `groupTimelineByMonth` | Replaced by the event-based timeline. Evidence dates stay available as a "show evidence" layer. |
| Trends / talking points (B) | "Thinking points" card: manual points (`ci_thinking_points`) plus ranked insights | Keep Thinking points as the person's own notes. Trends are a new generated, cited entity. They are not the same thing and must not share a card. |
| positioning axes (D3) | `ci_positioning_axes` and manual placements (`ci_positioning_placements`), "nothing is scored by AI" | Keep manual for now. AI-suggested axes and positions are out of scope for these four PRDs; the plan leaves a hook (section 9). |
| Dossier (A) | Header action "Export dossier": deterministic Markdown of a scope (`dossier.ts`, `DossierDialog`) | Two different artifacts. Rename the export to **Market dossier export** (scope-wide, no AI). The new per-company artifact is the **Company dossier**. |
| Statements (D) | Exploration → Statements: sentence-level excerpts derived on read, never stored | Signals are stored and reviewed. Statements stay as the raw exploration layer; a statement can be proposed as a signal. |
| operations (all) | `ci_operations` ledger, header `ActivityIndicator`, states `queued … stale` | New operation types: `dossier_composition`, `event_extraction`, `signal_extraction`, `competitor_discovery`, `trend_synthesis`. |
| AI tasks (all) | `getServerAiRouter()`, `CI_MODULE_ID`, `taskKind` `extraction` / `research_synthesis`, schema versions, deterministic excerpt validation in `validation.ts` | Reuse. New structured tasks follow the knowledge-candidate pattern in `profile-scan.ts`. |

Routes the PRDs name (`/competitive-intelligence/context/timeline`, `/competitive-intelligence/companies/:id/dossier`) predate the rail shell. They are kept as redirects in `next.config.ts`; the real surfaces live in the rail views below.

## 2. UI architecture

One rule: the rail views keep their job. Dataset collects, Exploration reads, Context interprets, Regulators monitors, Dashboards operates. Each PRD lands inside that split instead of adding a view.

### 2.1 Where each surface lives

| Surface | View | How it appears |
| --- | --- | --- |
| Onboarding stepper | `/onboarding` (rail shell, no rail item) | Linked from an **Onboarding checklist** card shown on Dataset and Context until all five checks pass. `SelfPrompt` becomes step 1 of this flow and is removed as a standalone popup. |
| Own company | Dataset → Companies | Existing Self toggle and "You" chip. |
| Source-class checklist (per company) | Dataset → Sources, per-company detail | New **Coverage** sub-view on the Sources tab: companies × source classes grid with manifest states. The same component renders inside the company page and in the dossier's Source register section. |
| Competitor candidates | `/onboarding` step 3, and Dataset → Companies ("Suggested competitors" strip while candidates remain) | Add / Ignore list with method, corroboration count and citations. |
| Source register | Dataset → Sources (new columns), company page, Company dossier section 7 | One `SourceRegisterTable` component: class, grade (default or override), monitoring state, last check, note, produced evidence count. |
| Signals | Exploration → **Signals** tab (new, next to Evidence and Statements) | Filter by company, claim type, buying stage, relation; occurrence count per signal; link to evidence spans. |
| Buying stage on evidence | Evidence detail page | Stage shown next to the topical classification, same correction control (prior + AI result + user correction). |
| Funnel coverage per company | Company page and Company dossier | Stage distribution bar, counts only. |
| Evolution timeline | Context → **Timeline** tab | Lanes per entity, Now marker, market-context band on top, filters, event modal, Trends side panel. |
| Company dossier | Company page → **Dossier** tab; Context → **Dossiers** tab (index of latest versions per company, next to briefs) | Versioned Markdown with sections, audience tags, readiness verdicts and gap lists. |
| Policy-change proposals | Dashboards → **Policy review** card | Read-only report from the feedback aggregation; links to the rule it would change. |

### 2.2 Navigation changes

- Context gets `TabLinks` like Dataset: `overview` (today's page), `timeline`, `dossiers`. The existing redirects `?tab=insights` and `?tab=briefs` resolve to `overview` and `dossiers`.
- Exploration adds the `signals` tab.
- Dataset → Sources adds a `view=coverage` toggle.
- Company page (`/competitive-intelligence/companies/:id`) gets tabs `profile` (today), `sources`, `dossier`. The review queue stays at the top of `profile` because it is where reviews are deep-linked.
- Header: "Export dossier" is relabelled "Export market dossier" and its dialog gains a "Company dossiers" section that includes the latest accepted dossier per company in scope.
- Redirects: `/competitive-intelligence/context/timeline` → `/context?tab=timeline`; `/competitive-intelligence/companies/:id/dossier` → `/competitive-intelligence/companies/:id?tab=dossier`.

### 2.3 Shared components (`components/rail/`)

- `review-queue/`: generalised queue that renders scan, proposal, event and signal groups with the existing Accept / Edit / Reject / Apply controls. Each group kind supplies its own item renderer; the decision list and Apply call stay shared.
- `source-register-table.tsx`, `coverage-grid.tsx`, `grade-badge.tsx` (two-axis grade with tooltip explaining the letters and numbers).
- `timeline/`: `timeline-canvas.tsx` (lanes, Now marker, zoom presets, cluster badges), `event-modal.tsx` (reuses the evidence-detail modal pattern), `trends-panel.tsx`.
- `readiness-gaps.tsx`: renders a readiness verdict as a gap list. Used by dossier sections, the brief, and Trends.
- `stage-badge.tsx` and `stage-correction.tsx` (same shape as `ClassificationForm`).
- `onboarding/`: `stepper.tsx`, `own-company-step.tsx`, `source-checklist-step.tsx`, `competitor-candidates.tsx`, `checklist-card.tsx`.

All new components use the `.rail-app` tokens and the primitives in `primitives.tsx` and `interactive.tsx` (`Modal`, `Tabs`, `SegmentedControl`, `ToggleChipRow`). No new CSS beyond the timeline canvas.

### 2.4 Copy and vocabulary

- "Self" stays the stored term; onboarding copy says "your company". The chip label stays "You".
- Grades are shown as `C2` with a tooltip: "Company-owned source, self-description. Tells you what they promise, not what the product verifiably does." Never a colour that implies good or bad.
- Review states are `proposed`, `accepted`, `rejected` (events, signals, trends). The knowledge candidate states (`pending`, `edited`, `rejected`, `applied`) are left as they are; the queue maps both to one label set.
- Every empty or unresolved state says what is missing and which step fixes it, following the existing `Unavailable` and `EmptyState` tone.

## 3. Data model (additive, forward-only)

Migration numbers after 0028 are free on main and in every worktree today. Claim them in this order; renumber if someone else lands first.

| Migration | Contents | Branch |
| --- | --- | --- |
| `0029_dossier_foundation.sql` | `ci_taxonomy_terms.dimension` (`topic` default, `buying_stage`) + seeded 8 stages; `ci_sources.reliability_grade`, `grade_override`, `register_note`, `monitoring_state`; `ci_evidence_workflow_state.processed_at`; new `ci_evidence_products` (evidence_id, product_type, product_id, created_at); `ci_feedback.decision`, `reason`, `policy_versions_json`, `pattern_json`; two new source classes are TS-only (`CI_SOURCE_CLASSES`) with CHECK widened where a CHECK exists | foundation |
| `0030_events.sql` | `ci_events` (id, company_id, event_date, date_precision `day\|month`, event_type CHECK list, description ≤140, context, state `proposed\|accepted\|rejected`, origin `extracted\|manual`, manual_note, supersedes_id, operation_id, created_at, reviewed_at); `ci_event_evidence` (event_id, evidence_id, excerpt); `ci_trends` (id, company_id nullable for market, statement, confidence, state, policy_version, operation_id, created_at); `ci_trend_citations` (trend_id, event_id nullable, signal_id nullable) | timeline |
| `0031_signals.sql` | `ci_signals` (id, company_id, statement, claim_type 1-4, confidence, state `proposed\|accepted\|edited\|rejected`, stage_prior, stage_ai, operation_id, scan_id nullable, created_at, reviewed_at); `ci_signal_evidence` (signal_id, evidence_id, excerpt, is_occurrence); `ci_signal_relations` (signal_id, relation_type CHECK `role\|persona\|segment\|geography\|time_context\|buying_stage\|taxonomy_term\|event`, value, ref_id nullable); `ci_evidence_stage` (evidence_id PK, prior_slug, prior_rule, ai_slug, ai_confidence, operation_id, created_at) | signals |
| `0032_dossiers.sql` | `ci_dossiers` (id, company_id, version, status `active\|superseded`, markdown, composed_at, operation_id, inputs_json, no_material_change bool); `ci_dossier_sections` (dossier_id, section_key, audience_tags_json, readiness `ready\|insufficient`, gaps_json, newest_evidence_at, stale bool); `ci_dossier_evidence` (dossier_id, evidence_id, excerpt, section_key) | dossier |
| `0033_onboarding.sql` | `ci_competitor_candidates` (id, name, normalized_domain unique, website_url, methods_json, occurrence_count, citations_json, state `suggested\|added\|ignored`, company_id nullable, operation_id, created_at, decided_at); `ci_onboarding_state` (id = 1, steps_json, completed_at) | onboarding |

Notes:

- Stages ride the existing taxonomy mechanism (`ci_evidence_classifications` with a `buying_stage` term), so stage correction reuses `ClassificationForm`, the correction state and `ci_feedback` with no new code path. `ci_evidence_stage` keeps the prior and the AI result side by side for the acceptance criterion "stores both".
- `ci_competitor_candidates` is a new small table rather than a manifest row: the manifest is keyed by scan and URL, while a candidate is a company that may not have a scan yet. This deviates from PRD C's storage note; the reason is recorded here.
- `ci_evidence` stays immutable. Every new table that cites evidence stores the exact excerpt and is validated by `validation.ts` before insert.

## 4. Shared services (foundation branch)

1. **`lib/competitive-intelligence/readiness.ts`**: `declareReadiness({ requirements })` returns `{ status, missing[], counts }`. Requirements are typed predicates over evidence summaries: `minDistinctEvidence`, `minRecentEvidence(days)`, `minSourceClassEvidence(classes, n)`, `minClaimType(type, n)`, `minAcceptedEvents(n)`, `minAcceptedSignals(n)`, `officialSourceRequired`. `assessBriefReadiness` is rewritten as one declaration and its tests keep passing unchanged.
2. **Grades**: `grades.ts` with `defaultGrade(sourceClass): { reliability: A-E; claimType: 1-4 }` and `effectiveGrade(source)`. Override writes `ci_feedback` with `decision: grade_override`.
3. **Review queue**: `profile-review-queue.ts` gains `event` and `signal` groups and a shared decision-list type. `CompanyProfileReviewQueue` is split into a container and per-kind item renderers.
4. **Feedback events**: `feedback.ts` with `recordDecision({ entityType, entityId, decision, reason?, policyVersions, pattern })`. Policy versions come from `CI_RANKING_POLICY_VERSION`, pipeline version, prompt schema versions. Every accept, edit, reject, correction, override and ignore in this plan calls it.
5. **Evidence products**: `markProcessed(evidenceIds, product)` writes `processed_at` and `ci_evidence_products`. Called when a signal, event, knowledge item or dossier version is applied.
6. **Regulator cap**: `enforceActiveOrganisationLimit` adds `industry_governance >= 5`.
7. **Vocabulary**: new source classes `review_site` and `support_site`; manifest classifier patterns for g2.com, trustpilot.com, capterra.com, sourceforge.net, `support.`, `help.`, `/docs`.

## 5. Work packages, one branch each

Branch names below are created off the plan commit on `claude/market-dossier-ui-plan-d0726c`. Base order: foundation first, then the four areas rebase on it once it merges.

### 5.0 `claude/dossier-foundation`

Scope: section 3 migration 0029 and section 4 services. No new screens except the grade column on Dataset → Sources (to prove the register columns end to end).

Tests: readiness declarations (brief gate parity), grade defaults and override feedback, review queue with mixed group kinds, `markProcessed` idempotency, regulator cap.

Done when: `npm run db:local:setup && npm test && npm run lint && npm run build` pass; Sources tab shows a grade per source; brief generation behaves exactly as before.

### 5.A `claude/company-dossier` (PRD A)

Depends on foundation. Benefits from D (signals feed sections 2 and 3) and B (section 6 events) but degrades honestly without them: those sections render gap lists until the other branches land.

Build order:

1. Migration 0032. `dossier-composition.ts`: deterministic path first. Section declarations with readiness requirements and audience tags:
   - snapshot: profile + accepted knowledge items (no gate)
   - promise: accepted signals with claim type 2, gate ≥3
   - product: knowledge items topic `products` plus signals claim type 1, gate ≥3
   - how it works: evidence from `product_documentation` or `support_site`, grade reliability B/C, gate ≥2 distinct
   - market presence: events of type `event_appearance` plus knowledge topic `company_moves`, gate ≥1
   - what is changing: accepted events in the last 90 days plus top insights, gate ≥1
   - source register: always renders
   - open gaps: always renders, generated from the other sections' `missing[]` plus register rows in `needs_manual_access` or `blocked`
2. API: `POST /api/v1/competitive-intelligence/companies/:id/dossiers` (compose, creates `dossier_composition` operation), `GET …/dossiers`, `GET …/dossiers/:version`, `GET …/dossiers/:version/download`. Composition checks `inputs_json` against the previous version and sets `no_material_change`.
3. UI: company page Dossier tab (freshness header, section cards with audience tags and stale badges, gap lists, version switcher, copy and download reusing `CopyBriefButton`). Context → Dossiers tab lists the latest version per company with freshness, next to the briefs list moved from the overview.
4. Source register: `SourceRegisterTable` with inline grade override and note editing (`PATCH /api/v1/competitive-intelligence/sources/:id/register`), and the manifest candidates that are not monitored.
5. AI prose: one structured task per ready section, input limited to accepted material with IDs, output sentence groups each citing IDs, validated by `validation.ts`. Uncited groups are dropped and reported. No eligible model → deterministic dossier labelled as such.
6. Export market dossier: include latest active company dossiers for the scope.

Tests: each gate with fixtures; citation validation finds zero uncited groups; no-material-change versions; archived company renders read-only and refuses recomposition; register shows a grade for every source.

### 5.B `claude/context-timeline` (PRD B)

Depends on foundation. Independent of A, C, D at the code level; Trends later consume signals when present.

Build order:

1. Migration 0030. Repository methods for events (list by scope, window, state, type; insert; supersede). Manual event form on the company page (`POST /api/v1/competitive-intelligence/companies/:id/events`); optional source URL goes through the normal collector and becomes the citation.
2. Context → Timeline tab: `timeline-canvas.tsx`. Lanes per entity in scope (Self first, distinct style), market band for `market_event`, `regulation_published`, `regulation_effective` (regulators' events always appear in the band). Window presets 90d, 1y, 2y, all; sticky Now; month-precision points drawn as a span; cluster badge when points overlap within 2% of the width. Filters in the URL: `window`, `types`, `state` (`accepted` default, `all` adds proposed in a dashed style), `showArchived`.
3. Event modal: attributes, evidence links, excerpt, provenance (operation, extraction version or manual note), supersession chain.
4. Extraction: `event-extraction.ts`, task `extraction`, schema `ci_event_candidates_v1`. Deterministic rejection of unknown types, dates not present in the excerpt or metadata, excerpts not found in normalized evidence. Candidates enter the review queue as `event` groups; Apply sets `accepted`, writes feedback and `markProcessed`. Trigger: a button on the company page ("Find events in evidence") and a per-scan option alongside the knowledge extraction.
5. Regulators: `enforceActiveOrganisationLimit` cap already in foundation; `AddSourceForm` class restriction confirmed; regulator events render only in the market band.
6. Trends: `trend-synthesis.ts`, task `research_synthesis`, input accepted events and signals for one entity, output statements each citing ≥2 IDs; readiness gate ≥3 accepted events. Side panel with accept/reject; selecting a trend highlights its events. Market-level trends cite events across entities.

Tests: ordering and precision rendering, future events right of Now, rejected events hidden from default view but kept, archived exclusion, extraction rejections, no-model unresolved state with manual events still rendering.

### 5.C `claude/onboarding-own-company` (PRD C)

Depends on foundation. Step 5 links to the Timeline tab; before B lands it shows the Context overview with the checklist's "timeline has ≥1 event" item unmet and explained.

Build order:

1. Own-company resolution: `POST /api/v1/competitive-intelligence/onboarding/resolve-own-company` accepts `{ name? , websiteUrl? }`. URL → bounded collector fetches the homepage and proposes a name (title, og:site_name, schema.org). Name → `recognition.ts` and the existing search-grounded discoverer propose candidate websites. The step shows the proposal and a Confirm button; confirming calls the existing create endpoint with `isSelf: true`. Nothing is saved before Confirm.
2. Source-class checklist: `coverage.ts` projects `ci_scan_manifest` rows and `ci_sources` into `{ sourceClass, state: found \| not_found \| needs_adapter \| blocked, decision }` per company. The step runs the initial scan (existing endpoint) and renders the checklist with Monitor / Collect once / Ignore / Needs manual access, writing manifest decisions through the existing review path.
3. Competitor discovery: `competitor-discovery.ts`. Query set per PRD, run through `search-discovery.ts` and `tavily-discovery.ts`, telemetry through the existing Cost Lab path, bounded to 8 queries. Names extracted from titles and snippets with a deterministic pattern set ("X vs Y", "alternatives to", "compare X and Y"), deduplicated by normalized domain, corroboration = distinct methods. Business-database provider: interface only, skipped when unconfigured. Own-site mining: same-domain links matching `compare|vs|alternative`. `POST /api/v1/competitive-intelligence/onboarding/discover` creates a `competitor_discovery` operation and writes `ci_competitor_candidates`. Add → existing create + Add & scan; Ignore → `state: ignored` + feedback. Cap 15 suggestions; portfolio cap message from `enforceActiveOrganisationLimit`.
4. Setup dashboard: `coverage-grid.tsx` (companies × source classes) on Dataset → Sources `view=coverage` and as onboarding step 4.
5. Contextualize: closing step renders the Timeline tab inline (or the Context overview before B), positioning map placeholder text, and first Trends if B has produced any. `checklist-card.tsx` reads `ci_onboarding_state` and recomputes the five checks from stored records on every render; `/onboarding` always resumes at the first unmet step.

Tests: identity never auto-saved, domain dedup and corroboration count, provider-absent degradation (manual add only, no suggestions), portfolio cap handling, idempotent resume on a populated workspace, query count bounded and logged.

### 5.D `claude/signals-stage-confidence` (PRD D)

Depends on foundation (stage vocabulary and readiness are there). Independent of A, B, C.

Build order:

1. Stage priors: `stage-prior.ts` with path and title rules per stage (`/pricing` → purchase_onboarding, `/vs/`, `/alternatives` → supplier_selection, `/docs`, `/help`, release notes → adoption_use, `/security`, `/compliance`, `/customers` → validation_consensus, and so on). Run in the deterministic pipeline stage; writes `ci_evidence_stage.prior_*` and a `buying_stage` classification row. AI classification extends the existing analysis task with a `buying_stage` field constrained to the seeded slugs; disagreement with the prior lowers the stored confidence by a fixed, versioned amount. Evidence detail shows prior, AI result and the correction control.
2. Signals: migration 0031. `signal-extraction.ts` runs with knowledge extraction from the same evidence set (one task, two output arrays, as `profile-scan.ts` already does for profile suggestions and knowledge candidates). Each signal: statement, claim type, relations from controlled lists (roles and segments as free text validated non-empty; `persona` matched to Personas IDs by name; `taxonomy_term` and `buying_stage` must be seeded slugs; `event` must exist), evidence spans validated. Candidates enter the review queue as `signal` groups. Exploration → Signals tab lists accepted signals with filters and occurrence counts.
3. Corroboration: the extraction prompt receives the company's accepted signal statements with IDs and may return `matchesSignalId`. Deterministic confirmation: normalized exact match auto-links; otherwise the queue shows "Same as existing signal?" with Confirm / New signal. Confirmed matches add an `is_occurrence` row, not a signal. Occurrence count enters `ranking.ts` as a bounded evidence-quality component under `CI_RANKING_POLICY_VERSION = "1.1.0"`; stored insights keep their version.
4. Readiness generalisation: already in foundation; this branch adds the `minAcceptedSignals` and `minClaimType` requirements and the Trends and axis-candidate declarations.
5. Feedback aggregation: `scripts/report-ci-feedback.mjs` (`npm run db:ci:feedback-report`) and `feedback-aggregation.ts` roll `ci_feedback` up by source class, host, claim type, stage, provider and model, with policy versions. Output is a Markdown proposal list ("stage prior for `/pricing` wrong in 7 of 9 corrections → change rule R12"). Dashboards → Policy review card renders the latest report read-only. Applying a proposal is a code change with a new policy version; the report never writes.
6. D7: `markProcessed` called on signal apply; evidence detail shows "Processed → signal S, knowledge K" links.

Tests: excerpt and relation validation, same claim on five pages → one signal with five occurrences, stage correction leaves evidence and history untouched, ranking policy version pinning, aggregation report changes nothing, no-model path classifies by prior and records unresolved extraction.

## 6. Sequencing

```
foundation ──┬── A company-dossier
             ├── B context-timeline
             ├── C onboarding-own-company
             └── D signals-stage-confidence
```

- Foundation is one PR, reviewed and merged first. It must apply migration 0029 to production before deploy (same process as 0020 and 0021).
- A, B, C, D can be developed in parallel on their branches. Each is one PR; each applies its own migration before its deploy.
- Suggested merge order after foundation: D (signals; A's sections 2 and 3 then have material), B (events; A's section 6 and C's step 5 then have a timeline), A, C. Any order works because every cross-dependency degrades to a gap list or an explained empty state.
- After all four land: one short follow-up PR for the redirects for the PRD routes, plus release notes in `market-dossier-release-notes.md`. The originally planned Export market dossier integration is superseded by the UI/UX audit A04 decision to remove aggregate export; individual company dossiers and stakeholder briefings remain.

Each PR runs `npm run db:local:setup && npm test && npm run lint && npm run build` and is verified in the local preview before review.

## 7. Deviations from the PRDs, stated

- Routes: PRD routes become redirects into the rail views (section 2.2).
- `is_own_company` → `is_self`; entity `kind` → `category` (section 1).
- Competitor candidates get their own table instead of manifest rows (section 3).
- Stages are taxonomy terms with a `dimension` column rather than a separate stage table, so corrections reuse the existing mechanism (section 3).
- "Thinking points" is not renamed to Trends: the manual card stays, Trends are a separate generated entity (section 1).
- Review-site and support-site source classes are added to the controlled list; the PRDs reference them without naming them as classes.

## 8. Open questions (do not block the build)

- D8 role views: v1 tags sections with audiences `product`, `sales`, `am_cs`, `support`, `marketing`. Filtering by tag in the UI is cheap and could ship with A, but it stays off until D8 is decided.
- Business-database provider for competitor discovery: no provider is configured; the interface ships, the step is skipped silently per PRD C.
- Positioning axes from signals (D3): candidate-axis suggestion needs accepted signals across ≥3 companies. Leave a readiness declaration in D; build the suggestion UI after D has real data.
- Near-duplicate detection across differently worded content is explicitly out of scope (PRD D non-goal).

## 9. Risks

- Migration numbers are shared across worktrees; check before claiming (see section 3).
- The timeline canvas is the only piece of real client-side layout work; prototype with a fixture of 60 events across 6 lanes before wiring data.
- Extraction cost: event and signal extraction run on the same evidence as knowledge extraction. Keep them in one router task per evidence set so a scan does not triple its AI spend; quotas in Settings apply unchanged.
- `service.ts` and `repository.ts` are large; new code goes in new files (`dossier-composition.ts`, `event-extraction.ts`, `signal-extraction.ts`, `competitor-discovery.ts`, `readiness.ts`, `feedback.ts`) with repository methods added in focused sections.
