# Build prompt: PMM OS Competitive Intelligence

This is a review-ready prompt for implementing the Competitive Intelligence module in the current P2000OS repository.

## Review choices

The source specification describes a broad long-term product. This prompt makes the following choices for the first production-shaped vertical slice:

1. **Supported evidence in v1:** public HTTP(S) HTML and plain text submitted by a user. PDFs, presentations, images, audio/video, authenticated sources, social-network APIs, and large binary uploads remain explicit unsupported/review states until object storage and format-specific extractors exist.
2. **Monitoring in v1:** on-demand source scans plus a bounded, authenticated “scan due sources” service that can be called by a scheduler. Do not claim always-on monitoring unless the deployed runtime is actually configured to invoke it.
3. **Storage in v1:** Cloudflare D1, matching the current application. Store only bounded text evidence; reject or flag oversized/unsupported content instead of silently truncating it. Keep the repository boundary replaceable and prepare large immutable originals for a future R2-backed adapter.
4. **Artifacts in v1:** company profiles, timelines, insights, trend summaries, and evidence-backed competitive briefs. Full battlecard authoring remains in the separate planned Battlecards module.
5. **AI explainability:** show evidence, structured rationale, confidence, versions, and routing metadata. Never request, store, or display hidden chain-of-thought.
6. **Authentication in v1:** retain the current private Sites access model. Protect internal ingestion/scan APIs with server-only keys; do not invent an application-owned role system.

If any of these choices should change, edit this section and the matching requirements below before running the prompt.

## Prompt

```text
You are working in the current P2000OS repository. Build the first production-shaped vertical slice of the PMM OS Competitive Intelligence module.

Product sources and precedence

1. Primary module specification:
   https://app.notion.com/p/Competitive-intel-3a86d162c06380f08802f5da06d2efe6
2. PMM OS product and architecture context:
   https://app.notion.com/p/3a46d162c06381afb1cad0537a3f7065
3. The current repository, its tests, and its documented runtime constraints.

Read the Notion pages through the connected Notion app when available. Treat the Competitive Intelligence page as product truth, the parent PMM OS page as the system boundary, and the repository as technical truth. If documentation and code disagree, preserve working behavior, record the discrepancy, and make the smallest coherent correction needed for this module.

Outcome

Deliver a working Competitive Intelligence module that lets a PMM:

- configure up to 10 monitored companies;
- add public sources or submit plain-text evidence;
- capture bounded public HTML/text as immutable, versioned evidence;
- run a deterministic processing pipeline before any AI step;
- classify evidence against a controlled taxonomy;
- generate structured, evidence-backed company analyses and insights through the existing AI Reasoning Router;
- rank insights with a transparent, versioned scoring policy;
- search and filter the evidence and insight repository;
- inspect every insight’s evidence, provenance, confidence, and generation metadata;
- give feedback, correct classifications, annotate records, and regenerate AI outputs without overwriting history;
- view a company summary, recent intelligence, activity timeline, trends, and a concise competitive brief.

This must be a real vertical slice, not static mockups. It must also remain useful and truthful when the database is empty, a source cannot be fetched, or no AI provider is configured.

Non-negotiable principles

- Raw evidence is append-only. A changed source creates a new evidence version; an unchanged source creates a retrieval/check record but not duplicate evidence.
- Deterministic processing precedes AI: URL validation, retrieval metadata, extraction, cleaning, canonicalization, hashing, exact deduplication, normalization, taxonomy validation, recency, and final ranking.
- AI outputs are versioned, replaceable, and independently regenerable.
- Every material AI claim and every insight must reference valid stored evidence IDs and supporting excerpts.
- Facts, observations, assumptions, implications, and recommended actions are distinct fields in stored outputs and in the UI.
- Preserve historical evidence, classifications, analyses, insights, briefs, feedback, and generation metadata.
- Never store or display chain-of-thought. “Why this matters” and “rationale” must be concise, user-facing conclusions grounded in cited evidence.
- Never fabricate data to make dashboards look populated. Use explicit empty, unavailable, unsupported, stale, and unresolved states. Test fixtures are allowed only in tests or clearly disposable local tooling.
- Do not bypass authentication, paywalls, robots controls, or other access restrictions. Record the source and flag it for review.
- Keep provider keys, ingestion keys, source-fetch logic, and AI execution server-side.
- Preserve AI Cost Lab, the AI Reasoning Router, and unrelated user changes.

Start with repository discovery

Before editing:

- inspect git status and preserve unrelated changes;
- read README.md, package.json, .openai/hosting.json, app/layout.tsx, app/page.tsx, components/app-shell.tsx, components/ui.tsx, app/globals.css, db/schema.ts, db/index.ts, the migration/setup scripts, and docs/ai-reasoning-router.md;
- inspect the AI router service, contracts, module policy, validation, persistence, provider profiles, and telemetry integration;
- run the relevant baseline tests before large edits;
- identify whether the current Sites/Worker deployment can invoke scheduled handlers. Implement and advertise only what is verifiably supported.

Use the current stack and conventions: TypeScript, React/Next App Router through Vinext/Vite, Cloudflare Worker, D1, Drizzle ORM, Zod, and the existing shared UI system. Add a dependency only when a small, maintained package materially reduces risk—for example, standards-compliant HTML parsing—and document why it is needed.

1. Workspace and navigation

- Add the module at /competitive-intelligence.
- Refactor the current Cost Lab-specific shell into route-aware module layouts or a small declarative shell configuration. Competitive Intelligence routes must have their own brand, navigation, and status while all existing Cost Lab routes retain their current behavior.
- Competitive Intelligence navigation must include Overview, Companies, Evidence, Insights, Briefs, and Settings/Sources as appropriate. Avoid dead navigation.
- Update the PMM OS hub so Competitor Intelligence is an available, linked module and the module counts/statuses are accurate. Keep AI Cost Lab available and the remaining three modules planned.
- Keep module boundaries explicit. Do not move Cost Lab screens into Competitive Intelligence or present the AI Reasoning Router as a user-facing module.
- Make all new screens responsive, keyboard accessible, and visually consistent with the existing PMM OS design tokens and components.

Required user routes

- /competitive-intelligence
- /competitive-intelligence/companies
- /competitive-intelligence/companies/[companyId]
- /competitive-intelligence/evidence
- /competitive-intelligence/evidence/[evidenceId]
- /competitive-intelligence/insights
- /competitive-intelligence/insights/[insightId]
- /competitive-intelligence/briefs
- /competitive-intelligence/briefs/[briefId]

Use a more compact route structure only if it improves the existing App Router architecture without reducing any required user journey.

2. Company portfolio and sources

Implement company create, read, update, archive, and list behavior with a hard MVP limit of 10 active companies. Each company supports:

- official name and slug;
- known legal entities;
- website;
- product URLs;
- social account URLs;
- configured monitoring sources;
- optional notes;
- active/archived status;
- created and updated timestamps.

Validate and normalize URLs server-side. A company can have multiple sources with source type, label, canonical URL, enabled state, scan cadence metadata, last check, next due time, ETag/Last-Modified where available, and latest result.

Archiving a company or disabling a source must not delete historical evidence or outputs.

3. Safe collection and immutable evidence

Support these v1 inputs:

- a configured, public HTTP(S) HTML source;
- a user-submitted public HTTP(S) link;
- user-submitted plain text with title, company, source note/URL, author, publication date, and language when known.

Build source acquisition behind a dedicated service/repository boundary. A source check must record its timing, status, HTTP metadata, redirect/canonical result, hash/result, and a safe public error code.

For network retrieval:

- accept only public HTTP(S) URLs;
- reject credentials in URLs and non-HTTP schemes;
- block localhost, loopback, link-local, private, reserved, and metadata-service destinations using platform-appropriate checks;
- revalidate every redirect target and use a small redirect limit;
- apply a timeout, bounded response size, and content-type allowlist;
- use conditional requests when ETag or Last-Modified exists;
- never render fetched HTML directly and never execute fetched scripts;
- distinguish blocked, authenticated, unsupported, too large, timed out, unchanged, captured, and failed outcomes;
- do not log fetched bodies or secrets.

Use conservative, named constants for fetch, redirect, and storage limits. Reject or flag content that exceeds them; do not silently truncate an “immutable original.” Document the chosen limits and any residual platform risk such as DNS rebinding.

For v1 HTML, preserve the bounded original response text and deterministically extract readable text and basic metadata. Normalize line endings and whitespace for processing without changing the stored original. Compute stable SHA-256 hashes for original and normalized content.

Evidence version rules:

- each captured version is an immutable row with its own ID;
- a source identity can have many evidence versions;
- a changed content hash creates a new version linked to the prior version;
- an unchanged hash records a successful no-change check without inserting duplicate evidence;
- the same content found through another source is retained in retrieval history and linked as an exact duplicate rather than silently discarded;
- near-duplicate detection may use a deterministic normalized fingerprint in v1; do not require embeddings merely for deduplication.

Do not pretend that PDFs, presentations, images, video/audio, authenticated sources, social APIs, or large binaries are supported. Persist an explicit unsupported/manual-review result so those adapters can be added later. Because .openai/hosting.json currently has no R2 binding, keep large immutable binary storage behind a documented future adapter rather than forcing it into D1.

4. Data model and migrations

Extend the current D1/Drizzle schema with cohesive ci_* tables. The exact normalized design is yours to finalize after inspecting existing patterns, but it must represent:

- companies;
- sources;
- source checks/retrieval history;
- immutable evidence versions and duplicate/supersession relationships;
- controlled taxonomy terms and evidence classifications;
- processing runs/stage outcomes;
- versioned company profiles/analyses;
- versioned insights and insight-to-evidence links;
- versioned briefs and their insight/evidence links;
- annotations, corrections, and feedback.

Use foreign keys, uniqueness constraints, and indexes for the primary list/detail/search paths. Keep core relationships queryable; use JSON only for bounded metadata or versioned structured payloads, not as a substitute for every relation.

Add a new idempotent migration and ensure local D1 setup applies it in the correct order. Seed only controlled reference data such as the taxonomy; do not seed sample companies, evidence, insights, briefs, or activity totals into production setup.

The initial controlled taxonomy must include the source specification’s categories:

Product, Pricing, Packaging, Positioning, Messaging, Audience, Launch, Partnership, Hiring, Leadership, Acquisition, Funding, Technology, Security, Compliance, Customer Story, and Thought Leadership.

AI may assign only existing taxonomy IDs. User corrections may add/remove valid assignments without mutating evidence.

5. Explicit processing pipeline

Implement the workflow as explicit, independently testable stages with persisted status and version metadata:

Configured company
→ source check
→ collection
→ immutable evidence
→ deterministic extraction
→ cleaning
→ exact deduplication
→ normalization
→ deterministic enrichment where practical
→ controlled classification
→ AI analysis
→ deterministic insight ranking
→ repository/presentation
→ user feedback

Do not build an autonomous agent loop. The module owns this bounded workflow and submits individual explicit tasks to the existing router.

At minimum, deterministic enrichment should recognize normalized dates, URLs, known company/product names from the configured portfolio, language metadata when supplied/detected reliably, and source/media type. Do not use an LLM for operations that are straightforward and reproducible.

Persist stable processing statuses and safe error codes so a failed analysis can be retried without recollecting evidence and a changed prompt/schema can regenerate outputs without altering source records.

6. AI Reasoning Router integration

Use getServerAiRouter() directly from server-side module code. Do not call a provider directly and do not expose the internal router HTTP API or key to the browser.

Use:

- moduleId: "competitor-intelligence";
- one task per explicit workflow step;
- dataSensitivity: "public" for public evidence;
- structured output with Zod/JSON Schema-compatible schemas;
- bounded workflowContext, cost, latency, and retry settings;
- stable instruction, output-schema, analysis, and ranking-policy versions.

Suggested task split:

- classification: assign only controlled taxonomy IDs and extract bounded entities/observations;
- research_synthesis: create a company/evidence analysis from selected evidence;
- summarization or generation: create a concise insight or competitive brief from validated analysis records.

The current production provider profiles do not advertise provider-native citation capability. Do not set requiresCitations merely to express evidence grounding, because that would make configured models ineligible. Instead, require structured evidenceRefs in the output schema and validate them deterministically against the exact evidence IDs supplied to that task. Reject unknown IDs, missing excerpts, and claims without evidence before persistence.

Store module-level output and provenance, including:

- router task ID and workflow ID;
- instruction, schema, analysis, and output versions;
- exact input evidence IDs;
- generated timestamp;
- confidence and status;
- superseded-by/supersedes relationships;
- concise evidence-grounded rationale;
- provider/model and router policy metadata by joining or safely copying public routing results where appropriate.

The module may store complete structured outputs needed by users. Cost Lab must continue to receive only privacy-bounded attempt telemetry; never send prompts, evidence bodies, full outputs, raw provider errors, or chain-of-thought to Cost Lab.

If no eligible model/adapter is configured or the task is unresolved, preserve the evidence and deterministic processing results, store/show an actionable unresolved analysis state, and allow retry. Never substitute generated fixture content.

7. Structured analysis, insight generation, and ranking

Define strict schemas that separate:

- verified facts with evidence ID and excerpt;
- observations;
- assumptions;
- recent changes;
- recurring themes/trends;
- strategic implications;
- risks;
- opportunities;
- recommended follow-up actions.

Each insight must store:

- title and concise summary;
- company and controlled categories;
- strategic importance;
- PMM relevance;
- confidence;
- novelty;
- recency;
- evidence quality;
- user-feedback contribution;
- final score and ranking-policy version;
- one or more supporting evidence links;
- generated date and analysis version;
- status such as active, superseded, corrected, or dismissed.

AI may propose the qualitative dimensions that need interpretation, but the final ranking must be deterministic. Implement a versioned ranking policy in code with configurable weights. Use this v1 default unless repository constraints justify a documented change:

- strategic importance: 25%;
- PMM relevance: 20%;
- confidence: 15%;
- evidence quality: 15%;
- novelty: 10%;
- recency: 10%;
- bounded user feedback: 5%.

Normalize every component to a documented 0–100 scale, clamp invalid values, make recency time-based and reproducible for a supplied clock, and expose the component breakdown in the insight detail UI. Add deterministic tie-breaking.

Not every evidence item must become an insight. Suppress low-value, unsupported, duplicate, or ungrounded candidates with a recorded reason.

8. Competitive brief

Allow a user to generate a versioned company brief from selected active insights/evidence. The brief must contain:

- company snapshot;
- what changed;
- why it matters;
- evidence-backed facts;
- strategic implications;
- risks and opportunities;
- recommended follow-up actions;
- source list with original URLs, publication/retrieval dates, and evidence IDs;
- generation/provenance metadata.

Support a clean browser view and copying/downloading the brief as Markdown. Preserve older brief versions. Do not implement the separate full Battlecards product inside this module.

9. Search, filters, and user feedback

Provide useful server-side search/filtering for:

- company;
- date range;
- source/media type;
- taxonomy category;
- processing/analysis status;
- confidence/importance band;
- free-text match across safe normalized titles/text/summaries.

User actions must include:

- helpful / not helpful feedback;
- bounded comment/context;
- classification correction;
- insight correction or dismissal without rewriting its evidence;
- annotation;
- regenerate analysis/insight/brief as a new version;
- retry a failed processing stage when safe.

Submit compatible output feedback to the existing router using its task-scoped feedback token while also preserving module-specific feedback. One user action must not be able to bypass router eligibility or overwrite historical output.

10. APIs and monitoring hook

Use server actions or route handlers consistently with the current codebase. Provide validated, server-only boundaries for company/source/evidence mutations and scan/process actions.

Implement a bounded scanDueSources(now, limit) service plus an authenticated internal endpoint suitable for a scheduler. Reuse the repository/service layer rather than duplicating workflow logic in the route. Add idempotency/concurrency protection so repeated calls do not create duplicate evidence or overlapping scans for the same source.

If scheduled Worker triggers are verifiably supported by the current Sites deployment, wire a conservative schedule to this service and document it. Otherwise leave the scheduler hook ready, document the missing deployment configuration, label monitoring as on-demand in the UI, and do not claim continuous operation.

Add health information for Competitive Intelligence without breaking /api/health. At minimum expose database availability, configured source count, last successful check, unresolved processing count, and whether AI analysis is configured/operational.

11. Required UI behavior

Overview:

- active companies out of 10;
- evidence captured and evidence changed recently;
- active/unresolved insights;
- source freshness/health;
- high-ranked recent intelligence;
- explicit empty and unconfigured states;
- primary actions to add a company, add a source/evidence, and scan due sources.

Company list/detail:

- company summary and top facts;
- source health and “capture now” action;
- latest insights;
- recent activity timeline;
- trend/category view;
- evidence and brief links;
- edit/archive behavior.

Evidence list/detail:

- search and filters;
- original/canonical URL and metadata;
- immutable version, hashes, retrieval history, duplicate/supersession links;
- stored original shown only as escaped/downloadable text, never executed HTML;
- normalized text;
- processing stages and classifications;
- linked analyses and insights.

Insight list/detail:

- ranking and filter controls;
- facts versus assumptions clearly labeled;
- full score breakdown;
- evidence excerpts and links;
- generation and routing provenance;
- feedback, correction, dismiss, and regenerate actions.

Brief list/detail:

- company and version;
- generated date/status;
- evidence-backed content;
- source list;
- copy/download Markdown action;
- prior versions.

All forms need pending, success, validation-error, and server-error states. Use semantic HTML, labels, focus management, visible focus, sensible heading order, and mobile layouts. Do not add decorative complexity that obscures provenance.

12. Testing and verification

Add focused unit and integration tests. At minimum cover:

- 10-active-company limit and archive behavior;
- URL normalization and rejection of unsafe/non-public targets;
- redirect target validation;
- retrieval size/content-type/timeout outcomes at the service boundary;
- immutable evidence and changed-versus-unchanged version behavior;
- cross-source exact duplicate linking;
- deterministic hash/normalization behavior;
- controlled taxonomy enforcement and correction;
- processing retry without evidence mutation;
- AI structured-output validation, including rejection of unknown/missing evidence references;
- unresolved AI configuration behavior;
- version-preserving regeneration;
- deterministic ranking, clock injection, clamping, policy version, and tie-breaking;
- feedback bounds and evidence preservation;
- brief provenance and version history;
- API/server-action validation, authentication where applicable, and idempotency;
- existing Cost Lab and AI routing behavior remains green.

Use dependency injection/fakes for source retrieval, clocks, IDs, and AI execution. Unit tests must not make live network or paid provider calls.

Run and fix:

- npm test
- npm run lint
- npm run build
- npm run db:local:setup

Then start the local app and manually verify the hub, all Competitive Intelligence routes, Cost Lab regression behavior, responsive layout, empty state, populated test/local state, failed source state, and unconfigured AI state. Use browser automation/screenshots when available.

13. Documentation and handoff

Update:

- README.md with the new module, local setup, environment variables, supported/unsupported evidence types, monitoring semantics, and truthful limitations;
- .env.example with any new server-only keys/configuration;
- a focused docs/competitive-intelligence.md describing architecture, schema, pipeline, ranking, AI provenance, API boundaries, security limits, operations, and extension points;
- health/API documentation as needed.

Do not overwrite this build-prompt file. Do not update or publish Notion pages unless explicitly asked.

At handoff, report:

- what was implemented;
- the important architecture decisions and why;
- routes, tables, APIs/actions, and environment changes;
- verification results with exact commands;
- security and data-integrity safeguards;
- remaining limitations, especially unsupported formats, storage, scheduling, and source integrations;
- any user decision still needed.

Definition of done

The build is done only when a user can add a company and public source, capture evidence, recheck it without duplicating unchanged content, create a new immutable version when it changes, inspect deterministic processing, generate or see an honest unresolved AI analysis, inspect an evidence-backed ranked insight, provide feedback, regenerate without overwriting history, and produce a versioned competitive brief—while all required tests, lint, build, and local D1 setup pass and existing Cost Lab behavior remains intact.
```

## Sources

- [Competitive intel](https://app.notion.com/p/3a86d162c06380f08802f5da06d2efe6)
- [PMM OS (P2000OS): Logic and Structure](https://app.notion.com/p/3a46d162c06381afb1cad0537a3f7065)
- Current P2000OS repository architecture and AI Reasoning Router documentation.
