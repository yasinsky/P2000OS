# Competitive Intelligence improvement plan

Baseline: commit `89795fc` (`Implement company profile enrichment workflow`)

Research basis:

- Current PMM OS code and local D1 state inspected on 2026-07-29.
- [Competitive intel — Discovery and end-to-end pipeline](https://app.notion.com/p/3a86d162c06380f08802f5da06d2efe6), especially the Discovery, Evidence Library, AI Analysis, and User Feedback sections.

## Outcome

Make Competitive Intelligence operationally understandable and recoverable:

1. A user can see every running collection, scan, analysis, and generation task from any Competitive Intelligence screen.
2. Overview counts represent current actionable work, and each count opens the correct filtered queue.
3. Archived companies retain evidence and configuration without appearing active or continuing scheduled collection.
4. A failed or unresolved step explains what succeeded, what failed, why, whether retry is safe, and what the user can do next.
5. Initial scans discover the source types defined in the product specification and promote only relevant, selected material into immutable evidence.
6. Resolution outcomes become structured signals for deterministic policy and routing improvements.

## Investigation findings

### Archived `example.com` remains visible

The archived company is `Northstar Cloud`; its enabled source is `Northstar newsroom` at `https://www.example.com/`.

This is not an evidence-retention problem. It is an active-scope filtering problem:

- `listSources()` joins `ci_sources` to `ci_companies` but does not filter company status.
- The Sources page calls `listSources()` with no archived/active option.
- `activeSources` counts every enabled source, including sources owned by archived companies.
- `listDueSources()` also does not filter archived companies, so an archived company's enabled source can still be collected by the due-source scheduler.
- Archiving changes only `ci_companies.status`; it neither suspends sources nor changes their presentation state.

Expected behavior: archiving preserves sources, evidence, checks, and history, but suspends collection and hides those sources from active views by default. A “Show archived” filter should expose them as read-only/suspended records.

### The two unresolved analyses

The Overview count refers to two rows in `ci_analyses`, not company-profile scan failures:

| Company | Evidence | Result |
| --- | --- | --- |
| Tangelo | Homepage, `https://tangelo-software.com/` | `RETRY_LIMIT_REACHED` |
| CtrlPrint | Contact page, `https://ctrlprint.com/contact-us` | `RETRY_LIMIT_REACHED` |

Both router tasks planned OpenAI `gpt-5-mini` as primary and Anthropic `claude-sonnet-4-5` as fallback. Each OpenAI response was recorded as `invalid_response`; the execution controller then used the second and final attempt on the same OpenAI model. The planned fallback was never attempted.

There is also one unresolved CtrlPrint company-profile extraction with the same pattern. It is not included in the “unresolved analyses” count because it lives in `ci_company_profile_scan_runs`.

Two observability gaps make the issue harder to resolve:

- Attempt history stores a generic provider-status validation failure but not the safe provider error code needed to distinguish request rejection, incomplete response, authentication, rate limiting, or another provider condition.
- The dashboard and sidebar count only `ci_analyses`; unresolved profile scans and failed scan stages are separate and largely invisible.

Human suggestions:
- Update retry policy, allowing 3 retries, based on error response recorded try backup model straight away or after request refinement to make it easier to take in. 
- Can this part be improved with some of the earlier developed Reasoning module in PMM OS? Examine all reletated to Reasoning module and Include this module in the scope, if it's relevant to address some issues roots there. 

### Tangelo's two “failed” scans

Both Tangelo scans successfully captured or reused the homepage and `/solutions/`. They then ended as:

`PROFILE_EVIDENCE_PERSISTENCE_FAILED`

The most likely cause is a canonical-URL collision inside one scan:

- The homepage links to slash and non-slash variants such as `/solutions` and `/solutions/`, plus several anchored variants.
- Discovery deduplicates requested URLs before fetch, but not final URLs after redirects.
- Multiple requested URLs can therefore converge on the same final canonical URL.
- `ci_company_profile_scan_evidence` has a `(scan_id, canonical_url)` primary key.
- Associations are inserted one by one, so a duplicate canonical URL can fail after earlier pages were already recorded.
- A broad catch converts the underlying database error into the generic persistence code and loses the failing URL and constraint.

The partial inserts are consistent with this explanation, but the swallowed exception prevents absolute confirmation. Fixing diagnostic persistence is therefore part of the first implementation phase.

### Misleading issue and failure language

- `sourceIssues` counts every historical source check whose status is not `captured` or `unchanged`; it is not a count of currently open, distinct issues.
- Profile-scan collection failures, persistence failures, and unresolved analysis are excluded from that count.
- “Partial failure” is shown even when zero pages were collected and the homepage failed. That is a collection failure, not a partial success.
- `failed`, `unresolved`, `blocked`, and `pending review` currently do not map to distinct user actions.
- The Overview “Review” link always opens Sources even when only analysis issues exist.

Human input:
- Make error messages actionable if there is a path to resolving a conflict of confirming information sufficiency/insufficiency - make this a clickable option. Make sure you reference app screens and tabs correctly, so deep linking is spot on. 
- Some errors are are just there due to lack of data, no need to address those, only focus on "something isn't working" signals.


## Product model

### Operational state vocabulary

Use one user-facing state model across task types:

| State | Meaning | Default action |
| --- | --- | --- |
| Queued | Accepted but not started | Wait |
| Running | Work is active | View progress |
| Awaiting review | System completed a proposal requiring a decision | Review |
| Partially succeeded | Useful evidence exists, but one or more bounded steps failed | Review failed steps |
| Succeeded | Requested work completed | View result |
| Blocked | A known external rule prevents collection, for example robots or authentication | Choose an allowed alternative |
| Unresolved | Evidence is safe but analysis did not produce an acceptable result | Retry analysis without recollection |
| Failed | No useful result was produced because of a system or persistence failure | Retry or report |
| Stale | A running task stopped heartbeating past its expected window | Resume or mark failed |

Historical records keep their original state. A later successful retry resolves the issue by linkage; it does not rewrite history.

### Unified task ledger

Add `ci_operations` as the operational source of truth for UI status:

- identity: `id`, `operation_type`, `parent_operation_id`, correlation/idempotency key;
- scope: optional company, source, evidence, scan, analysis, or brief IDs;
- state: queued/running/awaiting_review/partially_succeeded/succeeded/blocked/unresolved/failed/stale;
- progress: stage, completed units, total units, concise status message;
- diagnostics: safe error code, retryability, attempt count;
- lifecycle: initiated by, created, started, heartbeat, completed;
- result link and retry-of relationship.

Create the operation before work begins, update it at each durable stage, and finish it in a `finally` path. Existing domain tables remain authoritative for evidence, scans, analyses, and briefs; the operation ledger is the cross-workflow projection used by the status bar and issue queue.

Add a stale-task reconciler based on heartbeat plus operation-specific expected duration. Never leave an operation permanently “running” because a request disconnected.

### Top-screen running-task bar

Place a sticky status bar directly under the Competitive Intelligence top bar on every module route.

Collapsed state:

- spinner and “2 tasks running”;
- most relevant task, company, current stage, and elapsed time;
- expand control.

Expanded state:

- one row per operation, for example “Tangelo · Discovering sources · 7/18 candidates”;
- stage progress, start time, and link to the affected company/evidence;
- queued, running, and awaiting-review groups;
- completed/failed toast when a task leaves the active set.

Expose `GET /api/v1/competitive-intelligence/operations?state=active`. Poll quickly while active and slowly while idle; refresh immediately after the current browser initiates an operation. The server ledger, rather than component-local `pending`, makes status survive navigation and remain visible across tabs.

Phase 1 can keep current request-owned execution while writing durable progress. If work must reliably outlive a request, move execution behind the deployment's supported queue/workflow mechanism and return `202 { operationId }`; do not simulate background reliability in the browser.

## Issue Center and recovery flow

Add `/competitive-intelligence/issues` and a navigation item. Replace the single banner with scoped links:

- source/access issues;
- scan/collection issues;
- unresolved analyses;
- reviews awaiting a user decision.

The Overview summary should count distinct open issues in active scope, not historical events. Example:

> 0 source issues · 2 unresolved analyses  
> Evidence remains available. Two analyses can be retried without recollection.  
> Review analyses →

Each issue card should show:

- affected company and entity;
- workflow stage and safe error code;
- what succeeded and remains available;
- last attempt and occurrence count;
- whether automatic retry is appropriate;
- primary and alternative resolution actions;
- technical details in a disclosure, including operation/task IDs;
- resolution history.

Add:

- `ci_operational_issues`: stable fingerprint, type, scope, current status, occurrence count, first/last seen, resolution, and timestamps;
- `ci_issue_events`: immutable occurrences linked to operations with stage, URL, safe diagnostic details, and pipeline versions;
- `ci_resolution_signals`: structured outcome, chosen action, success/failure, user reason, and policy versions.

Fingerprint recurring issues by stage + safe code + normalized entity scope. One recurring fault should increment an issue, not inflate the Overview with every historical attempt.

### Error-specific resolution

#### `ROBOTS_BLOCKED`

Treat this as `blocked`, not a generic failed scan.

- Explain that PMM OS will not bypass the site's policy.
- Preserve the attempted URL and robots decision.
- Offer: add a different allowed public source, submit a public link/text manually, disable this source, or recheck robots later.
- Do not provide an automatic repeated retry unless the policy document has changed or the user explicitly requests a recheck.
- Record which alternative resolved the issue.

For Workiva, both historical attempts remain visible and one current issue is open until acknowledged or an alternative source succeeds.

#### `PROFILE_EVIDENCE_PERSISTENCE_FAILED`

Treat this as a system failure with collected/reused evidence explicitly listed.

- Deduplicate outcomes by final canonical URL and normalized hash before persistence.
- Retain requested URL aliases in the scan manifest.
- Persist scan associations atomically or use idempotent upsert semantics.
- Record the exact safe database/constraint code and failing canonical URL.
- Allow “Retry from collected evidence” when evidence already exists; do not refetch unchanged pages.
- Resolve the issue automatically when a linked retry reaches analysis or review.

For Tangelo, a successful repair should produce one association per final canonical page, while retaining `/solutions` as an alias of `/solutions/`.

Human input:
- Scanning pages from search engine archived version is a viable workaround if it works and if we can hint in UI the source. Suggested visualisation is a favicon image next to url preveiw.

#### `RETRY_LIMIT_REACHED`

Treat this as unresolved analysis; evidence remains complete.

- Show provider/model attempts and the safe failure category.
- Add “Retry analysis” that creates a new analysis version and supersedes the unresolved version.
- Do not recollect evidence.
- Change retry selection so a provider-level failure uses the planned fallback before consuming every attempt on the same model. A same-model retry remains useful for a clearly transient timeout/rate limit, but not for a deterministic request rejection or repeated invalid response.
- Persist safe provider error code and bounded message in attempt diagnostics.
- Let the user choose “Retry now”; keep provider choice governed by the router unless an admin diagnostic control is intentionally added.

## Initial scan redesign

Split the current “profile scan” into explicit bounded stages:

1. **Homepage validation** — verify the configured company and collect safe identity metadata.
2. **Source discovery** — identify source candidates from the configured company domain and supported integrations.
3. **Candidate qualification** — classify and score candidates against controlled source types and PMM relevance.
4. **Evidence seed** — collect only a small number of high-value, relevant items.
5. **Profile and signal analysis** — analyze selected evidence with provenance.
6. **Review** — approve sources, profile changes, and corrections separately.

### Targeted Discovery taxonomy

Use the source classes specified in Notion:

- corporate website;
- product documentation;
- blog;
- release notes;
- newsroom;
- press release service;
- LinkedIn;
- YouTube;
- podcast with transcript;
- business database;
- web archive;
- public newsletter;
- event website.

The MVP should distinguish:

- supported and collectable now: bounded public HTML/text;
- discoverable but requiring an adapter: PDF/media/social/business database;
- authentication/manual download required: record URL and request review;
- blocked or unsupported: explain why without bypassing controls.

### Discovery mechanics

- Seed from the configured homepage, submitted product/social URLs, sitemap/robots references, and a bounded set of same-domain navigation links.
- Use controlled path/title patterns per source class (`news`, `press`, `blog`, `resources`, `release-notes`, `changelog`, `docs`, `events`, and similar), not only profile terms such as `about`, `company`, and `contact`.
- If a search provider is configured, use bounded company-specific queries such as `site:company.example release notes`; do not perform internet-wide autonomous search.
- Normalize and deduplicate requested URLs before fetch and final URLs after redirects.
- Score candidates deterministically by source-class match, same-company confidence, supported access, recency signals, content uniqueness, and PMM taxonomy relevance.
- Preserve a scan manifest for every attempted candidate: requested/final URL, source class, decision, score components, status, and safe error. Do not store rejected page bodies as evidence.
- Promote a page into `ci_evidence` only when it passes relevance, support, and uniqueness gates or the user explicitly selects it.
- Store the immutable original once promoted. Preserve aliases and retrieval history without creating duplicate evidence.
- Present discovered source candidates for “Monitor”, “Collect once”, “Ignore”, or “Needs manual access”.

This keeps Discovery broad enough to find valuable channels while keeping the Evidence Library intentional.

## Learning loop

User action should create structured feedback without allowing uncontrolled self-modification:

1. Record the issue occurrence and current pipeline/policy versions.
2. Record the chosen resolution and optional user reason.
3. Link the retry/replacement operation.
4. Observe whether it succeeded and whether resulting evidence/analysis was useful.
5. Aggregate outcomes by error code, source class, host, redirect pattern, provider/model, and pipeline version.
6. Apply learning through versioned deterministic policy changes or router health/feedback inputs.

Examples:

- repeated slash/non-slash convergence → canonical-alias rule and regression fixture;
- robots issue resolved by newsroom URL → rank that allowed source class higher for that company, without weakening robots enforcement;
- provider fallback succeeds after primary invalid response → routing reliability signal;
- user ignores a low-value candidate → lower that pattern's discovery score after enough reviewed examples;
- corrected classification → existing controlled-taxonomy feedback, linked to the discovery/evidence operation.

Never train on raw evidence or user comments implicitly. Preserve consent, provenance, scope, and policy version for every signal.

Human input: 
- User story: I've reviewed a page with office locations, found for CtrlPrint company and that page has important profile information, such as all legal enteties listed. In add context field I'm describing why this page is useful - it gives info about where company has local presence and their legal names for ease of future mapping. So I want to highlight that, get that info in the system (suggesting a profile update, that I need to review and approve later - human in the loop). After that, the page can be archived (?) or sorted - need to check with existing status lables, but still linked to the Company profile data point.

## Delivery sequence

### Phase 0 — Diagnostics and correctness

- Add regression tests for final-URL convergence and duplicate scan associations.
- Persist safe underlying error codes and failing stage/URL.
- Make scan association writes idempotent/atomic.
- Fix router attempt ordering so planned fallback is reachable.
- Start processing-run records before AI execution and close them on every outcome.
- Add stale-state reconciliation.

Exit criteria: Tangelo-style redirects do not produce a persistence failure; a repeated primary provider failure reaches the fallback; failures remain diagnosable.

### Phase 1 — Scope and count fixes

- Make active scope explicit in repository queries.
- Exclude archived companies from Sources, active-source totals, due scans, dashboard issues, and default evidence/insight filters where appropriate.
- Preserve archived records behind “Show archived”.
- Suspend enabled sources while their company is archived; restore their prior configuration when the company is restored.
- Replace historical event counts with distinct current issue counts.

Exit criteria: `example.com` is absent from active Sources and never appears in due scans, but remains accessible with Northstar's archived history.

### Phase 2 — Operation ledger and status bar

- Add `ci_operations`, repository/service transitions, active-operations API, and sticky status bar.
- Connect profile scans, source scans, evidence analysis, due scans, and brief generation.
- Replace component-local-only progress with operation-backed progress.

Exit criteria: a task started on one page remains visible after navigation, shows stage/progress, and cannot remain running indefinitely after interruption.

### Phase 3 — Issue Center and guided recovery

- Add issue/event/resolution-signal storage.
- Build filtered issue queues and error-specific actions.
- Link Overview/sidebar counts directly to the correct queue.
- Add retry-from-evidence and replacement-source flows.

Exit criteria: every open count resolves to named records with a safe next action; successful linked retries close issues without rewriting history.

### Phase 4 — Targeted initial discovery

- Add the controlled source taxonomy and scan manifest.
- Implement source-class discovery, final-URL deduplication, qualification, and evidence promotion gates.
- Add candidate-source review.
- Separate company-profile suggestions from monitoring-source decisions.

Exit criteria: the initial scan reports discovered, qualified, promoted, skipped, blocked, and manual-review totals; rejected pages are not stored as evidence.

### Phase 5 — Learning and policy review

- Aggregate resolution signals and expose diagnostic metrics.
- Feed provider outcomes into router health/selection.
- Add a versioned review process for discovery scoring and canonicalization rules.
- Add fixtures from resolved real cases.

Exit criteria: Tangelo, Workiva, and retry-limit outcomes become reproducible regression fixtures and measurable policy inputs.

## Verification plan

### Repository and service tests

- archived-company sources are excluded by default and from due scans;
- archived evidence and source history remain retrievable;
- issue counts use current distinct fingerprints;
- canonical aliases converge without duplicate-key failure;
- partial persistence cannot leave an operation incorrectly marked successful;
- retries reuse evidence and create a superseding analysis;
- provider fallback is attempted after a non-useful primary retry;
- stale operations reconcile safely.

### Collection tests

- slash/non-slash, fragments, query tracking parameters, and redirect convergence;
- supported, blocked, authenticated, unsupported, oversized, and cross-domain outcomes;
- source-class detection for every Discovery taxonomy item;
- only qualified/promoted pages enter immutable evidence;
- scan manifest retains decisions and safe failures.

### UI tests

- global task bar persists across navigation and handles multiple tasks;
- banner links to analysis issues when analyses are unresolved;
- zero-success homepage failure is not labeled “partial”;
- issue actions explain evidence preservation and retry scope;
- archived toggle clearly labels suspended sources;
- Tangelo shows successful page collection plus the exact failed stage;
- Workiva shows policy block and allowed alternatives.

### Migration/data remediation

After deploying the schema and behavior:

- suspend Northstar's source because its company is archived, without deleting it;
- create issue records from the latest relevant historical failures;
- keep Tangelo's two historical scan rows and link them to a new repair retry;
- retry the two unresolved evidence analyses after router diagnostics/fallback are fixed;
- mark earlier issues resolved only when the linked operation succeeds or a user explicitly acknowledges an allowed terminal state.

## Definition of done

- No active-screen metric silently includes archived-company operations.
- Every running task has a durable operation, progress stage, and terminal or stale transition.
- Every issue count opens a filtered, actionable queue.
- Every failure distinguishes preserved evidence from work that must be repeated.
- Retry never recollects immutable evidence unless collection itself is the failed or explicitly requested stage.
- Initial discovery targets the specification's source classes and stores only selected evidence.
- Resolution outcomes are structured, versioned, attributable, and usable for controlled system improvement.
