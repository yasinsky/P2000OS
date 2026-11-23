# Competitive Intelligence

Competitive Intelligence is the evidence-first market-monitoring module in PMM OS. It turns bounded public competitor material into versioned, searchable evidence and explainable product marketing intelligence without mixing raw sources, deterministic processing, AI output, or human corrections.

## Product boundary

The module owns:

- company portfolios and monitored public sources;
- immutable evidence, retrieval history, exact duplicate links, and source versions;
- deterministic extraction, cleaning, normalization, hashing, enrichment, controlled classification, and ranking;
- versioned AI analyses and evidence-backed insights;
- feedback, annotations, corrections, timelines, and competitive briefs.

It does not own CRM, sales pipelines, roadmap planning, campaign execution, general document collaboration, internet-wide search, legal/compliance advice, automatic business decisions, or the separate full Battlecards product.

## Routes

### Current user journey

The root opens Dataset, not a module picker. Dataset contains Files, Companies, Sources, Personas and Regulators. Exploration supports evidence/Statements, explicit public gap search and cited reading; optional chat-extracted dates remain reviewed Timeline candidates. Context contains reviewed Timeline events, insights, comparisons, positioning and company/stakeholder outputs. Dashboards operates the workspace; Settings configures capture and budgets.

Company selection uses All/subset/**Reset to all**, with no Competitors-only mode. Regulatory management is in Dataset; independently labelled regulatory market context connects the same sources, Statements, accepted Signals and Timeline events without copying them into each competitor. Aggregate market-dossier export is removed; individual company dossiers and stakeholder Markdown remain. Preparation, search, reading and acceptance are explicit separate actions. See the [A01-A14 summary](ui-ux-implementation-summary-2026-10-26.md) and [README](../README.md) for the current contracts, coverage and rollout boundaries.

### Retained details, redirects and operational routes

These are compatibility/detail paths, not the primary navigation:

- `/competitive-intelligence`
- `/competitive-intelligence/companies`
- `/competitive-intelligence/companies/:companyId`
- `/competitive-intelligence/evidence`
- `/competitive-intelligence/evidence/:evidenceId`
- `/competitive-intelligence/insights`
- `/competitive-intelligence/insights/:insightId`
- `/competitive-intelligence/briefs`
- `/competitive-intelligence/briefs/:briefId`
- `/competitive-intelligence/sources`
- `/competitive-intelligence/issues`

Mutation and integration routes live under `/api/v1/competitive-intelligence`. The scheduler-compatible due-scan route requires `COMPETITIVE_INTELLIGENCE_API_KEY`, falling back to `INGESTION_API_KEY`. Browser-triggered mutations inherit the private Sites access boundary; provider and ingestion credentials never reach browser code.

Company-profile enrichment uses:

- `PATCH /api/v1/competitive-intelligence/companies/:companyId` for validated profile or archive-state changes;
- `POST /api/v1/competitive-intelligence/companies/:companyId/profile-scans` for one synchronous initial, manual, or bulk scan;
- `GET /api/v1/competitive-intelligence/companies/:companyId/profile-scans` for collection, analysis, suggestion, and review history;
- `POST /api/v1/competitive-intelligence/companies/:companyId/profile-scans/:scanId/retry` for an analysis-only retry from that scan's preserved evidence;
- `POST /api/v1/competitive-intelligence/companies/:companyId/profile-scans/:scanId/review` for atomic accept, edit, reject, and apply decisions.
- `POST /api/v1/competitive-intelligence/evidence/:evidenceId/profile-proposals` for explicit evidence-to-profile proposals;
- `POST /api/v1/competitive-intelligence/companies/:companyId/profile-proposals/:proposalId/review` for atomic proposal review;
- `GET /api/v1/competitive-intelligence/operations?state=active` for the global task bar;
- `POST /api/v1/competitive-intelligence/operations/:operationId/discard-review` for a structured, non-destructive review-discard outcome;
- `GET /api/v1/competitive-intelligence/issues` and `POST /api/v1/competitive-intelligence/issues/:issueId/resolution` for current faults and structured outcomes;
- `POST /api/v1/competitive-intelligence/archive-snapshots` for user-selected public snapshot recovery.

## Data model

Migration `drizzle/0004_competitive_intelligence.sql` adds:

- `ci_companies` — company identity, notes, monitored URLs, and active/archive state;
- `ci_sources` — configured source URL, cadence metadata, conditional-request state, and latest result;
- `ci_source_checks` — append-only retrieval/check history, HTTP metadata, status, and safe error codes;
- `ci_evidence` — immutable original and normalized text, hashes, version, duplicate, and supersession relationships;
- `ci_taxonomy_terms` and `ci_evidence_classifications` — controlled taxonomy plus user correction state; correction events are retained in `ci_feedback`;
- `ci_processing_runs` — pipeline version, deterministic/AI stage outcomes, and retry history;
- `ci_analyses` — router task/provenance, strict structured output, version, confidence, and unresolved state;
- `ci_insights` and `ci_insight_evidence` — ranked output plus exact evidence excerpts and claims;
- `ci_briefs` and `ci_brief_evidence` — versioned Markdown brief composition and its evidence set;
- `ci_feedback` and `ci_annotations` — human outcome/context without evidence mutation.

Migration `drizzle/0005_company_profile_enrichment.sql` adds:

- `ci_company_profile_scan_runs` — trigger, scan-start company version, lifecycle state, router provenance, version metadata, safe failure state, and aggregate review outcome;
- `ci_company_profile_scan_evidence` — every successful, reused, versioned, or failed collection result for a scan;
- `ci_company_field_suggestions` — field-level proposed values, operations, confidence, rationale, exact evidence references, and durable review decisions;
- `ci_company_profile_revisions` — append-only before/after profiles for manual and scan-applied changes.

A partial unique index prevents concurrent active profile scans for one company. A separate initial-scan index makes redirect-triggered initial collection idempotent. Failed or unresolved extraction can be retried from its immutable evidence without fetching public pages again. The replacement operation links to the failed operation through `retry_of_id`, while both scan histories remain available.

Migration `drizzle/0006_competitive_intelligence_reliability.sql` adds safe AI-attempt diagnostics, archived-source preservation fields, the `ci_operations` ledger, current/occurrence/resolution issue tables, discovery manifests and URL aliases, archive-retrieval provenance, evidence workflow state, versioned evidence proposal runs, and field-level evidence provenance. It generalizes profile suggestions and revisions so a suggestion belongs to either a scan or an evidence proposal without creating a fake scan.

Migration `drizzle/0010_company_knowledge_layer.sql` adds targeted research topics to profile scans, evidence-backed knowledge candidates, accepted company knowledge items, and explicit item-to-evidence/source relationships. A candidate never becomes knowledge until a user accepts or edits it.

Database triggers still reject `UPDATE` and `DELETE` against `ci_evidence`. Workflow state, aliases, archive retrievals, and profile relationships live in separate records.

## Reliability, operations, and current issues

Every request-owned collection, scan, analysis, evidence proposal, and brief task creates a durable operation before work starts. The shared states are `queued`, `running`, `awaiting_review`, `partially_succeeded`, `succeeded`, `blocked`, `unresolved`, `failed`, and `stale`. Meaningful stages update progress and heartbeat timestamps. The sticky task bar polls faster while active, survives navigation, links to the exact scan/proposal review, and states truthfully that work remains owned by the initiating request. Awaiting reviews older than `CI_REVIEW_STALE_AFTER_HOURS` (24 by default) are visually distinct. “Discard review” resolves the operation, rejects but retains pending suggestions, leaves evidence untouched, and writes a structured `ci_resolution_signals` outcome.

The Issue Center counts distinct open fingerprints in active-company scope. A fingerprint combines stage, safe code, and normalized entity scope. Another occurrence increments the current issue and adds an immutable event; it does not create another Overview count. Awaiting review is shown separately because it is a user decision, not a malfunction. Empty valid output or confirmed evidence insufficiency is an honest outcome and never inflates failure counts.

Successful recovery resolves by a structured signal and replacement-operation linkage. Historical scans, checks, operations, attempts, analyses, and suggestions retain their original outcomes. Stale queued/running operations reconcile after a missed heartbeat rather than remaining permanently active.

## Active and archived scope

Repository list methods default to active companies. Archived companies and all related sources, evidence, checks, scans, analyses, suggestions, revisions, operations, insights, and briefs remain retained. `Show archived` exposes them with read-only/suspended labeling.

Archiving atomically stores each source’s prior enabled/status state, disables due collection, and clears its due time. Restoring the company restores the exact saved state instead of inventing a new configuration. Scheduled/due collection, default metrics, Issue Center counts, and the active task bar exclude archived-company work.

## Discovery manifests and canonical convergence

Initial discovery seeds from configured company/product/social URLs and bounded same-domain navigation. It classifies the controlled source classes: corporate website, product documentation, blog, release notes, newsroom, press-release service, LinkedIn, YouTube, podcast transcript, business database, web archive, public newsletter, and event website.

Candidate scoring is deterministic across source-class match, same-company confidence, access support, recency signals, uniqueness, and PMM relevance. Selected, ignored, adapter/manual-required, blocked, failed, and canonical-duplicate decisions are retained in `ci_scan_manifest`; rejected candidate bodies never become evidence.

Requested URLs and redirect targets are normalized before and after fetch. Fragments, tracking parameters, default ports, slash variants, redirects, and normalized hashes converge without losing requested aliases. Scan-to-evidence associations use idempotent upserts, so a Tangelo-style `/solutions` and `/solutions/` collision cannot turn preserved evidence into a false persistence failure.

## Passive annotations and explicit profile proposals

**Add context without changing the source** remains passive: it inserts only an annotation and never starts AI or edits a company profile. **Propose profile update** is a separate explicit evidence-detail action. It creates an operation and versioned proposal run and supplies the current profile, exact selected immutable evidence, and clearly labeled optional user guidance to the router. Guidance directs attention but is not proof.

Suggestions are limited to the existing controlled profile fields. Every item must cite the selected evidence ID, an exact stored excerpt, source URL, claim, rationale, and confidence. Unknown fields, invented excerpts, invalid URLs/operations, and out-of-company evidence are rejected deterministically. Empty valid suggestions complete honestly.

Pending profile suggestions and knowledge candidates appear in one review queue on the company page. Scan and evidence-proposal sets share the same Accept, Edit, Reject, rejection-reason, and Apply review controls. Every pending scan and proposal is included; completed sets and resolved items do not contribute to the queue count. Existing `?scan=` / `?proposal=` links prioritize their set, and both `#profile-scan-review` and `#profile-review` anchors reach the queue.

Each set still submits a complete decision list to its existing endpoint and applies atomically with optimistic concurrency, a profile revision, router feedback, reviewed/profile-linked workflow state, and field-level provenance back to immutable evidence. Evidence proposals appear first by default because they require their original company version; scans can be reviewed against the latest profile after a proposal is applied. A stale evidence proposal links back to its evidence to propose an update. Evidence and annotations remain unchanged and visible after review.

## Manual archived snapshot recovery

Archive recovery is never automatic. The user must enter a distinct public snapshot URL from an issue card. The normal URL, SSRF, redirect, robots, authentication, content-type, byte, and timeout boundary is reused. PMM OS does not search the internet for archives, choose a vendor, bypass access controls, or fetch arbitrary favicons.

Accepted snapshot content passes normal uniqueness and evidence gates, is stored immutably, and displays original target plus snapshot URL, archive host, optional snapshot date, retrieval time, and initiator. The UI labels the archive source in text and warns that snapshot claims may be stale.

Database triggers reject `UPDATE` and `DELETE` against `ci_evidence`. A changed source inserts a new evidence version linked to the previous row. An unchanged response or normalized hash creates a source-check record without duplicating evidence. Matching content from another source is kept in retrieval history and linked through `duplicate_of_id`.

## Processing pipeline

```text
Configured company
→ source check
→ bounded collection
→ immutable evidence
→ deterministic extraction
→ cleaning and normalization
→ SHA-256 exact deduplication
→ controlled classification
→ structured AI analysis
→ deterministic ranking
→ repository and presentation
→ user feedback
```

The module owns this explicit workflow. It does not use an autonomous-agent loop.

Deterministic stages run before AI. The current enrichment detects dates and source metadata when supplied, configured company context, media type, URLs, and controlled PMM categories. Classification uses seeded taxonomy IDs; AI output can only reference allowed taxonomy slugs.

New processing runs store pipeline version `2.0.0`; historical rows retain their original versions. Failed or unresolved analysis can be rerun without recollecting or changing evidence.

## Company-profile enrichment

Adding a company always persists its manual profile before any AI work. Users can choose **Add & scan** or **Add without scan**. The first option redirects to the saved company and starts one idempotent initial scan. Every creation field remains editable under Company profile, where updates reuse creation normalization and require `expectedUpdatedAt`; stale writes return HTTP 409 and never replace newer manual information.

The profile collector is bounded and deterministic:

- it requires the configured public HTTP(S) website and starts with the homepage;
- it extracts and ranks same-domain links containing `about`, `company`, `products`, `solutions`, `platform`, or `contact`;
- it fetches no more than five ranked pages in addition to the homepage, with concurrency limited to two;
- it rejects cross-domain candidate redirects and reuses the source collector’s SSRF, robots, redirect, timeout, byte, and content-type controls;
- when any safely classified homepage acquisition failure occurs and OpenAI is configured, it runs bounded company-specific web searches instead of aborting discovery or bypassing access controls;
- it retains search citations in the scan manifest, retries at most four candidates through the normal collector, and marks inaccessible citations `indexed_only`;
- it stores the cited model summary as a clearly labelled secondary search-grounded report, never as a copy of an original page;
- it detects configured social-network links but does not crawl them;
- it records individual collection failures while keeping successful material;
- it limits the structured extraction input to six documents, 40,000 normalized characters per document, and 120,000 characters in total.

Successful pages enter `ci_evidence` with `acquisition: company_profile_scan`. An unchanged canonical URL reuses the immutable evidence row. Changed content creates a new version through `previousEvidenceId`; exact content found elsewhere keeps its `duplicateOfId` relationship. These pages do not automatically run the normal insight-analysis pipeline.

After collection, one structured extraction task is sent to the AI Reasoning Router under module ID `competitor-intelligence`. The model receives the current stored profile and can propose only `name`, `websiteUrl`, `legalEntities`, `productUrls`, `socialUrls`, or `notes` (shown as **Context**). Deterministic validation rejects unknown fields or evidence, invented excerpts, out-of-scan source URLs, invalid URLs, invalid operations, out-of-range confidence, and values outside creation bounds. A candidate can proceed to review only when its source is anchored to the configured company website, a matched social profile, or a named LinkedIn person profile that still requires the existing explicit reviewer decision. Search-grounded suggestions must use a retained citation URL and are capped at 70% confidence. Invalid or unavailable routing is stored as unresolved rather than generating fallback suggestions.

The company page also provides targeted fact discovery for pricing, products, partnerships, positioning, company moves, or a short custom topic. An explicit research request adds bounded topic-aware web queries even when the company site is directly collectable. Search reports and successfully collected cited pages enter immutable evidence through the same acquisition boundary.

Extraction returns profile suggestions separately from up to twelve concise knowledge candidates. Each candidate uses the controlled PMM taxonomy and must cite an exact stored evidence span plus an allowed original source URL. Pending items are ranked by confidence. Reviewers can accept all candidates at 80% confidence or higher in one action, then handle lower-confidence exceptions individually. Accept, edit, and reject remain explicit decisions.

Applying the complete review atomically preserves profile decisions and writes each accepted fact to `ci_company_knowledge_items`. `ci_company_knowledge_item_sources` connects that item to immutable evidence, the exact supporting excerpt and claim, and the original public URL. The company knowledge section exposes both the stored evidence route and original source link. Array profile additions still normalize and deduplicate; scalar replacement remains explicit. Profile application checks the company against the scan-start `updatedAt`, writes a revision when profile fields changed, preserves all review outcomes, and submits one aggregate router feedback result when a feedback token exists.

The Companies page derives active, unscanned, website-configured candidates from stored records and invokes their existing per-company endpoint sequentially with visible progress. Archived companies are excluded.

## Source acquisition and security

Supported public source types are `text/html`, `application/xhtml+xml`, and `text/plain`. Plain text can also be submitted with company, title, source URL, author, language, and publication date.

The collector:

- accepts public HTTP(S) only;
- rejects URL credentials, localhost, local/internal names, private/reserved IPv4, metadata destinations, and literal IPv6 in v1;
- manually validates up to three redirect targets;
- checks applicable robots rules;
- uses a 12-second request deadline;
- reads at most 1,000,000 bytes of source material and 64,000 bytes of robots policy;
- applies a content-type allowlist and conditional `ETag`/`Last-Modified` requests;
- stores fetched markup as inert text and never renders or executes it;
- logs safe codes and metadata, never evidence bodies or secrets.

Firecrawl is the primary page transport when the server-only
`FIRECRAWL_API_KEY` is present. PMM OS first retrieves and evaluates
`robots.txt`, then makes one bounded Firecrawl scrape for raw HTML and markdown,
with at most one retry for a provider-originated 5xx response. Without a
Firecrawl key, the direct body-fetch implementation remains the fallback.

Capture is capable but proportionate. The documentation-discovery loop (below) may
use stealth browser profiles, residential proxies and automatic challenge solving
through the selected provider, for **public, unauthenticated pages only**, and only
after a concrete block (403, a 429 that survives back-off, a detected challenge page).
A missing/unretrievable robots policy blocks the provider call, robots denials remain
terminal at every level (including `/unblock`), final URLs are revalidated, and
target authentication/access failures remain explicit. Logins, cookies or sessions of
a person, form submission, paywalled areas and personal-data pages are never used.
Unsupported/private destinations and sources classified for manual/adapted
access are still rejected. Firecrawl proxy selection defaults to `auto` and can
be changed with `COMPETITIVE_INTELLIGENCE_FIRECRAWL_PROXY` (`basic`, `stealth`,
`enhanced`, or `auto`). Provider AI extraction, cookies, and login credentials
are not enabled. Firecrawl does not expose conditional `ETag`/`Last-Modified`
requests, so exact normalized hashes remain the unchanged-content safeguard.
Stored evidence metadata records `direct` or `firecrawl` transport and the
provider-reported credit count. Target-site failures are not blindly retried;
provider-originated 5xx failures receive at most one retry, and both attempts
are recorded separately in bounded telemetry.

Each provider attempt also writes a privacy-bounded Cost Lab usage event with
one page unit plus a distinct credit count; target URLs, page bodies, and the
credential are excluded. Firecrawl is registered as a `tool` provider with
model `firecrawl-scrape`, keeping it out of Reasoning model selection while
placing its pre-reasoning evidence-acquisition usage in the same Cost Lab
ledger. Tavily discovery similarly records search and credit units under
`tavily-search-advanced`. Both have a temporary zero monetary valuation: usage
units remain visible while money is intentionally ignored until audited rates
are configured.

Firecrawl solves JavaScript rendering and transient transport failures, but
does not grant permission to collect or reuse content. Source terms, copyright,
privacy rules, and any official-API preference still need to be assessed for
the intended use.

Hostname validation cannot completely remove DNS-rebinding risk in every Worker network environment. The module documents that residual risk and keeps acquisition behind one service boundary so a stricter outbound proxy/resolver policy can replace it.

Oversized content is rejected rather than truncated because a truncated body is not an immutable original. PDFs, office documents, media, authenticated sources, social APIs, and large binaries receive explicit unsupported/review states. A future R2 adapter should store bytes while D1 retains their searchable metadata and relationships.

## AI analysis and provenance

The module invokes `getServerAiRouter()` with:

- module ID `competitor-intelligence`;
- public data sensitivity;
- structured JSON output;
- explicit workflow, cost, latency, retry, instruction, schema, and analysis versions.

The router remains responsible for provider eligibility, deterministic selection, bounded fallback, validation, persistence, health, and Cost Lab telemetry.

Provider-native citation capability is not required. Instead, the module output schema requires `evidenceId`, `excerpt`, and `claim` fields. After router validation, a deterministic module validator rejects:

- unknown evidence IDs;
- excerpts not present in the exact normalized evidence supplied to the task;
- facts or insights without evidence;
- categories outside the controlled taxonomy.

The UI presents concise rationale, evidence, score factors, provider/model, router policy, task ID, and generation version. It never asks for, stores, or displays chain-of-thought. Cost Lab continues to receive privacy-bounded attempt telemetry rather than prompts, evidence bodies, full outputs, or raw provider errors.

When no eligible model is configured, deterministic evidence processing still succeeds and the module stores an actionable `unresolved` analysis. It never inserts sample output to make the experience look populated.

## Ranking

Ranking policy `1.0.0` normalizes each dimension to 0–100:

| Dimension | Weight |
| --- | ---: |
| Strategic importance | 25% |
| PMM relevance | 20% |
| Confidence | 15% |
| Evidence quality | 15% |
| Novelty | 10% |
| Recency | 10% |
| Bounded user feedback | 5% |

Recency is calculated from the publication date, falling back to retrieval time, against an injected clock. Values are clamped and rounded. Ties resolve by score, generation timestamp, then stable ID. Candidates below the initial 35-point threshold are not stored as active insights.

Feedback changes only its bounded component and is also submitted to the AI Reasoning Router when a task feedback token exists. It never bypasses eligibility or changes source evidence.

## Competitive briefs

Briefs are versioned Markdown artifacts composed from the company, active ranked insights, and exact evidence set. They contain:

- company snapshot;
- what changed;
- why it matters;
- risks, opportunities, and recommended follow-up;
- original source links, dates, and evidence IDs;
- insight/evidence provenance and brief-composition version.

The current brief renderer starts with a deterministic Phase 0 readiness gate: at least two distinct evidence hashes, one evidence item from the last 90 days, and one completed evidence-backed insight. Insufficient inputs create a short, plainly labeled “not ready” record with the missing prerequisites; the completed-looking analysis template is not rendered and no AI model is called. Users can view, copy, or download Markdown. Full Battlecards remain a separate planned PMM OS module.

The Evidence Library groups results by company before showing evidence cards. Its filter deliberately exposes only the compact competitor taxonomy from Product through Thought Leadership. Exact-hash duplicate links are company-scoped. `npm run db:ci:audit-cross-company-duplicates` runs a read-only local D1 report for historical links that require manual review; it does not rewrite immutable evidence.

## Monitoring and operations

Monitoring is on-demand until a scheduler is configured:

- individual source checks run from company and source pages;
- the private UI can scan up to 10 due sources;
- `POST /api/v1/competitive-intelligence/scans/due` is the bounded, API-key-authenticated scheduler hook;
- each source uses a compare-and-set `scanning` state to prevent overlapping checks;
- exact hashes and source versions make repeated calls idempotent at the evidence layer.

`GET /api/health` reports Competitive Intelligence database status, configured source count, last successful check, unresolved processing, active operation count, current issue counts, operation/issue endpoints, `execution_model: request_owned`, and current on-demand monitoring mode. Background jobs remain `not_configured`.

When direct homepage collection fails with a safe acquisition error, the bounded OpenAI Responses web-search fallback records its billable usage through the internal D1 Cost Lab sink. This includes HTTP errors, timeouts, unsupported responses, unavailable transports, and policy/access failures; unexpected internal errors still fail closed. Because reasoning-model web search is agentic, the fallback uses a 120-second deadline, low search context and low reasoning effort for supported models, caps a run at six web-search calls, and reserves 6,000 output tokens for the cited synthesis. Deployments can set `OPENAI_SEARCH_TIMEOUT_MS` from 10,000 through 300,000 milliseconds. The telemetry preserves the actual response model, provider request ID, uncached/cached input, output, reasoning tokens, web-search call count, scan trace, timeout budget, response status, content-shape counts, and a stable scan event ID. It never stores response text or source URLs. The telemetry event is still written as `partial` when the provider response is billable but later citation/content validation fails. Search queries, response text, citations/evidence bodies, and credentials are not copied into Cost Lab.

Company-profile extraction uses a 240-second cumulative background budget split into at most two 120-second model attempts. A timeout moves directly to the planned distinct fallback, with time reserved before the primary starts. The extraction schema allows at most one suggestion for each of the six supported profile fields. Provider/model and actual attempt count are retained for unresolved work.

## Local setup

`npm run db:local:setup` applies the Competitive Intelligence migration and seeds only the controlled taxonomy. It does not create companies, sources, evidence, insights, briefs, or activity totals.

Run `npm run db:ci:remediate` after migration when historical local data exists. It is idempotent and offline: it suspends archived-company sources, projects latest historical faults with occurrence counts, and reconstructs historical manifests/aliases without retrying providers or live pages.

The full validation sequence is:

```text
npm run db:local:setup
npm test
npm run lint
npm run build
```

Unit tests use injected fetch responses, clocks, and IDs; they do not make live network or paid-provider calls.

## Current limitations

- No scheduled trigger is configured by this repository.
- Firecrawl and Tavily configuration is deployment-specific; `.env.local` is
  ignored and production must receive the server-side variables separately.
- No queue/workflow binding is configured; operations are durable but execution is request-owned.
- Archived snapshot discovery is manual URL entry only; there is no archive-vendor integration.
- D1 stores bounded text evidence; R2 is not configured for large originals.
- No PDF, presentation, image, audio/video, authenticated-source, social API, or business-database adapter exists yet.
- Robots parsing implements the relevant allow/disallow subset rather than every non-standard extension.
- Exact normalized hashing is implemented; semantic near-duplicate detection remains an extension.
- Application-owned roles are not implemented; the deployed site relies on private Sites access.
- AI analysis requires an eligible configured server-side provider/model profile.


## Documentation discovery (structure mapping and hypothesis loop)

PRD: `docs/documentation-discovery-prd-prompt.md`. Code: `lib/competitive-intelligence/doc-discovery/`,
migration `0037_documentation_discovery.sql`, routes under `/api/v1/competitive-intelligence/doc-discovery/`.

Flow: seed a documentation root -> capture a **structure snapshot** (titles, hierarchy,
snippets; no article bodies) -> deterministic completeness verdict (`complete | truncated |
insufficient | blocked`) -> one AI reading/mapping task over the whole tree and the
own-company/vendor context -> up to 8 falsifiable hypotheses with at most 5 candidate pages
each (30 per loop) -> **explicit PMM approval** -> collection of approved pages only
(each tagged `why_selected`) -> per-hypothesis verdict (`strong | weak | refuted | inconclusive`)
with exact-substring quotes -> PMM review (accept / edit / reject) and source-register entry.
An `insufficient` or `blocked` map never reaches AI reading; the manual link feed
(single page or structure root, up to 25 links, same boundary as automatic collection) is
offered instead and works with no model configured.

Capture tool: one workspace-level choice (Firecrawl or Browserless, `GET/PUT .../doc-discovery/settings`);
an unconfigured tool cannot be selected, there is no automatic cross-provider fallback except that a Browserless plan or rate limit (HTTP 402/429 on the provider call, not a target-site status) is served by Firecrawl when it is configured (60 s cooldown before Browserless is retried; each snapshot records the transport that served it), the choice
applies to jobs started afterwards, and every snapshot/evidence record stores the transport used.
Browserless needs `BROWSERLESS_API_TOKEN` (optional `COMPETITIVE_INTELLIGENCE_BROWSERLESS_BASE_URL`);
the token is redacted from errors, logs and Cost Lab. Request shapes follow docs.browserless.io
(verified 2026-10-29): `/map` (Cloud plans only) and `/smart-scrape` take `proxy` in the body
(datacenter at L0-L1, residential from L2), `stealth=true` is added from L2, and L3 uses `/unblock`
with `proxy=residential`. The target site's status is read from `/smart-scrape`'s `statusCode`.
Not yet exercised against a live account.

Access policy (per host): escalation ladder L0 standard -> L1 provider fallback -> L2 stealth ->
L3 proxy + challenge solving, remembered per host for 7 days and logged (`ci_host_escalations`);
<=2 concurrent requests per job, >=1 s between requests per host (Crawl-delay/Retry-After honoured
as back-off), circuit breaker after 3 consecutive 403/429/5xx (host blocked 24 h), 200 provider
requests per host per day, per-host `do not scan`, and a one-time reviewer acknowledgement before
the first scan. Hosts on the company's registrable domain are accepted; other domains need a
retained reviewer declaration (`ci_declared_hosts`).

A site that answers `robots.txt` with 401/403 (bot protection on the policy file itself) no longer
ends the scan outright: the file is retrieved through the workspace-selected capture tool,
escalating to stealth/proxy only after the block, and its rules are enforced exactly as for a
directly fetched file. If it still cannot be read, or a rule disallows the path, the call stays
blocked. This applies to every collection path, including source discovery.

Accepting a hypothesis sets the collected pages' register entries to collect-once or monitored,
marks the evidence assessed, and sends up to five pages through the existing profile-proposal
review queue (knowledge candidates stay review-first). Collected pages are linked to a register
source when collected (state collect-once); rejecting a set marks them ignored. Blocked or
insufficient snapshots do not hold the 24-hour window and are never the diff baseline. The UI
is the company page's Documentation tab; release-notes import is part of the single Dataset → Files upload and review flow (.md entries plus an optional manifest.json); the daily
cron also expires stale hypotheses.

`ci_hypothesis_pages` is the manifest for documentation collection (origin, hypothesis, why selected,
transport, status, evidence). It deliberately does not write `ci_scan_manifest`, whose rows must belong
to a profile scan run that onboarding, the portfolio and the Sources register read; the unused
`origin`, `hypothesis_id` and `why_selected` columns on that table are reserved and stay empty.

Hypotheses not reviewed within 30 days become `expired` and stay visible. Refresh takes a new
snapshot (never mutating the old one), diffs it, makes no AI call on an empty diff, and reads only
added/retitled/moved nodes; vanished branches are proposed for review. Captured release-notes
Markdown files (frontmatter + `manifest.json`) import as `release notes` evidence deduplicated by
`content_hash` (`.../doc-discovery/release-notes`).
