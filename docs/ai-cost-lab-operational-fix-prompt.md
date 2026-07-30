# Implementation prompt: make AI Cost Lab operational

Work in the existing PMM OS repository. Diagnose from the code and database state below, then implement and verify the fix. Preserve the current architecture, D1 persistence, Sites hosting metadata, existing Competitive Intelligence behavior, and all user data. Do not add demo usage or fabricate provider-confirmed spend.

## Goal

Make AI Cost Lab display the real AI usage that PMM OS has already recorded and reliably capture every future billable provider operation.

The immediate product outcome is:

- historical router attempts appear in the Cost Lab usage ledger and dashboards;
- future router attempts are written to Cost Lab without requiring an HTTP call back into the same hosted application;
- direct provider calls outside the router, especially OpenAI search-grounded company discovery, are also recorded;
- the UI and health endpoint expose telemetry gaps instead of reporting a misleading operational/empty state;
- estimated, provider-reported, and invoice-confirmed costs remain semantically distinct.

## Confirmed diagnosis

Treat these as established findings and verify them before changing code:

1. `lib/ai-routing/service.ts` selects `NoopRoutingTelemetry` unless both `COST_LAB_URL` and a Cost Lab/ingestion key are set.
2. The production Sites runtime has provider credentials and `INGESTION_API_KEY`, but no `COST_LAB_URL` or `COST_LAB_INGESTION_KEY`. Local `.env.local` has provider credentials only. Router execution therefore spends tokens and persists its own attempt records while Cost Lab telemetry silently does nothing.
3. The README calls `COST_LAB_URL` a seed-helper setting, which contradicts its hidden runtime requirement in `getServerAiRouter()`.
4. `D1RoutingRepository.recordAttempt()` already stores durable token counts, provider/model, timestamps, status, latency, and estimated cost in `ai_task_attempts`. `ai_task_runs` supplies project, module, workflow, and task context.
5. Cost Lab pages read only `usage_events`, so they ignore the durable router ledger.
6. Current local D1 evidence at investigation time:
   - `usage_events`: 0 rows
   - `ai_task_runs`: 13 rows
   - `ai_task_attempts`: 24 rows
   - all 24 router attempts are unmapped to `usage_events`
   - attempt window: `2026-07-29T08:28:34.621Z` through `2026-07-29T15:53:24.072Z`
   - estimated router cost: `$0.102255`
   - Anthropic / `claude-sonnet-4-5`: 8 attempts, 19,443 input tokens, 2,351 output tokens, `$0.093594`
   - OpenAI / `gpt-5-mini`: 16 attempts, 11,732 input tokens, 2,864 output tokens, `$0.008661`
7. `lib/competitive-intelligence/search-discovery.ts` calls OpenAI `/responses` directly for web search and discards the response usage. That spend never reaches either `ai_task_attempts` or `usage_events`.
8. `/api/health` currently labels the ingestion API operational whenever D1 is reachable. It does not check whether internal telemetry is enabled or compare router attempts with Cost Lab events.
9. The external Cost Lab client is best-effort, has only an in-memory retry, and can lose events. A same-application call through the private production URL also adds unnecessary authentication, routing, timeout, and deployment-URL failure modes.
10. In `app/api/v1/usage-events/route.ts`, `metadata.provider_reported_cost_usd` is written into `confirmed_cost_usd_micros`. In `lib/cost-lab-data.ts`, any non-null confirmed column is labeled `confirmed`, so a provider-reported estimate cannot actually appear as `provider-reported`. Invoice-confirmed and provider-reported values must not be conflated.

## Required implementation

### 1. Create one reusable D1 ingestion repository

Move the D1-backed `UsageRepository` implementation out of `app/api/v1/usage-events/route.ts` into a reusable server-only module, for example `lib/d1-usage-repository.ts`.

Requirements:

- accept the D1 database binding as an explicit dependency;
- retain duplicate detection, effective-dated rate lookup, exchange-rate lookup, fixed-point calculation, event storage, and missing-rate issue creation;
- keep `ingestUsageEvent()` as the single normalized validation/calculation path;
- let the authenticated external API route use this same repository;
- do not expose provider or ingestion secrets to client code;
- do not store prompts, inputs, outputs, or evidence bodies in Cost Lab telemetry.

### 2. Replace same-app HTTP telemetry with an in-process D1 sink

Add a D1-backed `AiRoutingTelemetry` implementation that converts each router attempt into a normalized `UsageEventPayload` and calls `ingestUsageEvent()` directly with the shared D1 repository.

Wire this sink unconditionally in `getServerAiRouter()` whenever `env.DB` is available. Internal PMM OS telemetry must not depend on `COST_LAB_URL`, `COST_LAB_INGESTION_KEY`, or `INGESTION_API_KEY`.

Keep `client/cost-lab.ts` and authenticated `POST /api/v1/usage-events` for genuinely external producers. Clarify that distinction in `.env.example` and README.

Use a stable external event ID compatible with the current adapter:

```text
{taskId}:{attemptNumber}:{attemptType}
```

Map attempt status as follows:

- provider success and deterministic validation passed → `success`
- provider success but validation failed → `partial`
- provider error, timeout, or invalid response → `failed`

Use the attempt completion timestamp (not a later reconciliation time) as the usage timestamp. Include routing metadata, provider request ID, retry/attempt number, and trace/task ID. Preserve the existing privacy boundary.

Telemetry failure must still not fail the user’s AI task, but it must produce a structured warning and remain detectable as an unmapped durable router attempt.

### 3. Backfill the durable history idempotently

Add a forward-only D1 migration that creates normalized `usage_events` for every existing `ai_task_attempts` row without a matching stable external event ID.

Join:

- `ai_task_attempts` to `ai_task_runs` for project/module/workflow/task;
- project/provider/model slugs to their Cost Lab reference rows;
- the effective active `rate_versions` row at the attempt timestamp;
- the effective USD/SEK exchange rate when one exists.

Preserve:

- original attempt timestamps;
- input, cached-input, and output token counts;
- provider/model;
- latency and request ID;
- attempt type, validation result, routing reason, failure category, and retry reason in privacy-safe metadata;
- the router’s already-persisted estimated USD micros as the historical estimated amount unless recalculation is proven equivalent.

Make the migration safe to rerun with `NOT EXISTS`/unique-ID protection. Never delete or rewrite `ai_task_attempts`, `ai_task_runs`, Competitive Intelligence records, or existing legitimate `usage_events`.

If reference data is missing, do not drop the attempt. Store it as unresolved where possible and create a diagnostic issue. Add a reusable reconciliation function or protected repair command for future orphaned attempts; it must be idempotent and observable.

For the current local snapshot, the first reconciliation should map all 24 attempts and show approximately `$0.102255` of estimated router spend before adding separately captured direct-search usage. Do not hardcode those counts or totals in product code because the database will continue changing.

### 4. Instrument direct OpenAI web-search usage

Extend `lib/competitive-intelligence/search-discovery.ts` to parse and return the OpenAI Responses API usage and request ID:

- input tokens;
- cached input tokens when present;
- output tokens;
- reasoning tokens when separately reported and billable;
- web-search call count if the applicable rate model supports it.

Give the search-discovery operation explicit telemetry context from the company profile scan, including scan ID/trace ID and a stable external event ID. Record it through the same in-process Cost Lab ingestion path even when the provider response is usable but downstream citation/content validation fails.

Suggested normalized dimensions:

- project: `pmm-os`
- module: `competitor-intelligence`
- workflow: `company-profile-scan`
- task: `search-grounded-discovery`
- provider: `openai`
- model: the actual response model

Do not double-count a call that is retried or reconciled. If direct provider calls exist elsewhere, enumerate and instrument them or route them through a common provider wrapper. Add a repository-wide test or documented check that prevents new paid `fetch()` calls from silently bypassing telemetry.

### 5. Preserve correct cost semantics

Keep three separate concepts:

- `estimated`: locally calculated from token/unit usage and an effective rate version;
- `provider-reported`: a cost returned by a provider operation or provider usage API but not reconciled to an invoice;
- `confirmed`: imported/reconciled billing cost.

Do not write `metadata.provider_reported_cost_usd` into confirmed columns. Add a dedicated provider-reported column if needed, with a forward migration and type/UI updates. Existing confirmed fields must be reserved for billing reconciliation.

Verify cached-token semantics end to end. Provider adapters currently normalize `inputTokens` as uncached input and `cachedInputTokens` separately; the Cost Lab calculator must charge each category exactly once.

Do not claim that the Cost Lab total equals the provider invoice. The operational fix should immediately show complete internal estimated usage. Provider organization cost imports can be a later, separately credentialed reconciliation feature.

### 6. Make missing telemetry visible

Extend `/api/health` with a `cost_lab_telemetry` component that reports at least:

- total/recent router attempts;
- total/recent normalized usage events;
- count of router attempts with no matching usage event;
- last router attempt timestamp;
- last Cost Lab ingestion timestamp;
- internal sink status;
- external ingestion API readiness separately from database reachability.

Mark the telemetry component `degraded` when unmapped attempts exist or the latest router attempt is newer than the latest normalized event beyond a small tolerance. Do not mark the ingestion API operational merely because `SELECT 1` succeeds.

On Cost Lab Overview and Usage, add an honest empty/diagnostic state:

- zero attempts and zero events → “No AI usage recorded yet”
- attempts exist but normalized events are missing → show a telemetry-gap warning with count and a safe repair path
- events exist → show the ledger and totals normally

The shell’s “Cost data connected” state must distinguish database connectivity from actual telemetry freshness.

### 7. Tests and verification

Add or update tests for:

1. Router usage is captured with no `COST_LAB_URL` and no ingestion key.
2. One router attempt produces one durable attempt and one normalized Cost Lab event.
3. Re-reporting/reconciliation is idempotent.
4. Historical attempts are backfilled with the correct project/provider/model mapping, timestamps, statuses, token counts, and estimated total.
5. Direct OpenAI search records usage, including when downstream parsing/validation fails after a billable response.
6. Missing rates create unresolved events and issues rather than dropping data.
7. Cached input is not double charged.
8. Provider-reported cost is not labeled invoice-confirmed.
9. Health reports a deliberate split-ledger fixture as degraded and a fully mapped fixture as operational.
10. Telemetry contains no prompt, request input, response output, evidence body, or credentials.
11. Existing ingestion, routing, Cost Lab calculation, and Competitive Intelligence tests still pass.

Run the full test suite, lint, and production build. Initialize a disposable local D1 database, create a real mock/router attempt, and verify the data path through:

```text
AI operation
  → ai_task_attempts
  → normalized usage_events
  → Cost Lab Usage
  → Overview/Costs aggregates
  → /api/health telemetry status
```

Also query the migrated current database and report:

- attempts found;
- events inserted;
- unresolved events;
- remaining unmapped attempts;
- estimated USD total before and after;
- any discrepancy and its reason.

Do not deploy or change production environment values as a substitute for the code fix. After a clean verification, deploy the saved version through the existing Sites project and confirm the live Cost Lab shows current estimated usage and zero unexplained router-attempt gaps. Update the PMM OS README, AI Reasoning Router documentation, and canonical product documentation to describe the internal D1 sink, external ingestion contract, reconciliation status, and cost-source labels.

## Acceptance criteria

- Cost Lab no longer shows an empty ledger when durable paid router attempts exist.
- All existing eligible router attempts are backfilled exactly once.
- Every future router attempt is normalized without a same-site HTTP dependency.
- Direct OpenAI web-search spend is represented.
- The overview total equals the sum of resolved normalized events for the selected period.
- The current attempt-to-event gap is zero, or every remaining gap is explicitly unresolved with a visible reason.
- Provider-reported and invoice-confirmed costs are not conflated.
- Telemetry health becomes degraded for a deliberately created gap.
- No prompts, outputs, secrets, or Competitive Intelligence evidence content are stored in Cost Lab.
- Full tests, lint, build, migration verification, and live post-deployment checks pass.
