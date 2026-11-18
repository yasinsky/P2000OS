# Handoff: AI routing performance, model usage, visibility, agility

For another AI model (or engineer) continuing this work. Written 2026-11-17 after an audit of the AI routing layer. Read all of it before changing code.

## How to work on this

- **Ask questions.** If anything here is ambiguous, or a decision depends on facts not in this file, ask the user (Dimmi) before building. Prefer a short question over a wrong assumption.
- **Ask for access to anything you need that is not mentioned here**: production logs (Cloudflare Workers logs/tail), D1 data (`ai_task_runs`, `ai_task_attempts`, `ai_task_feedback`, `usage_events`, `ci_operations`), Cloudflare analytics and D1 metrics (rows read/written per query), Langfuse traces, provider dashboards (OpenAI, Anthropic, Google), the deploy workflow history, and anything else that would turn a guess into a measurement. Do not guess where the data can be read.
- Everything in "Findings" below came from reading code, not from production data, unless it says otherwise. Verify with data before you build on it.
- Project conventions (deploys, migrations, merges) are in the user's memory notes and `docs/`. Deploys are run by the user through the GitHub workflow; do not deploy or run heavy tests against production on your own. Wrangler and tsx tests need to run outside the sandbox.

## The incident that prompted this (most urgent)

Production started failing with:

```
D1_ERROR: Your account has exceeded D1's free tier daily row read limit.
Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.
Trigger: GET /api/v1/competitive-intelligence/operations   (2026-11-17T20:26Z)
```

The free tier allows 5 million row reads per day. Once exceeded, every D1 query fails until midnight UTC, so the whole app is down for database-backed features, not just AI. The user suspects heavy deploy and testing activity. Treat that as one hypothesis, not a conclusion. Candidates below are the code paths most likely to read many rows; none has been measured.

### Suspected row-read hot spots (verify each with D1 metrics before fixing)

1. **`GET /api/v1/competitive-intelligence/operations`** ([route](../app/api/v1/competitive-intelligence/operations/route.ts)). Every call runs `reconcileStaleOperations` first ([repository.ts:3233](../lib/competitive-intelligence/repository.ts)): an `UPDATE ci_operations ... WHERE state IN ('queued','running') AND datetime(COALESCE(heartbeat_at, started_at, created_at)) <= datetime(?, '-15 minutes')`, then `failStaleProfileScans`. Wrapping the columns in `datetime()` defeats any index on them, so this can scan far more rows than the handful it updates. It then runs `listOperations` with `limit: 200`.
2. **Polling.** [activity-indicator.tsx](../components/rail/activity-indicator.tsx) polls this endpoint every 4 s while any operation is moving, 30 s otherwise. [competitive-intelligence-actions.tsx](../components/competitive-intelligence-actions.tsx) polls it every 4 s / 30 s per open company page. Each open tab multiplies it. Hidden tabs stop polling, but background tabs that become visible catch up immediately. Several tabs times a long-running scan times 4 s adds up.
3. **Routing evidence query.** `D1RoutingRepository.getPerformanceEvidence` ([d1-repository.ts](../lib/ai-routing/d1-repository.ts)) joins `ai_task_runs`, `ai_task_attempts` and `ai_task_feedback` with `LIMIT 500`, once per eligible model, on every AI task. It filters on `module_id, task_kind, output_format, quality_tier` plus `provider_id, model_id` on the attempts table. Check that a covering index exists; otherwise this is up to ~500 rows times models times tasks.
4. **Quota check.** `evaluateCandidates` ([candidate-selector.ts](../lib/ai-routing/candidate-selector.ts)) calls `quotaAdvisor.checkQuota` once per model. Each call refreshes the scope and runs a usage query, and `withMonthlyCap` ([monthly-cap.ts](../lib/monthly-cap.ts)) sums `usage_events` for the month. `readMonthlyCap` does `SUM(...) FROM usage_events WHERE timestamp >= month start AND key_source = 'pooled'`, a growing range scan that gets worse every day of the month.
5. **Per-task overhead.** `readEconomyOrder` is a settings read per economy task. A single workflow can make 8+ AI calls, each paying items 3 to 5.
6. **Deploy and test activity.** Check whether the deploy workflow, migrations, probes, or any seed or fixture step reads large tables, and whether tests or scripts were pointed at the production database. `npm test` is intended to be local, but confirm no test hits remote D1.

### First steps for the incident

- Ask the user for the Cloudflare D1 analytics (rows read by query and by hour) and the Workers request counts per route for the last 24 h. That tells you which of the above is real.
- Check indexes with `EXPLAIN QUERY PLAN` for the queries in 1, 3 and 4.
- Cheap, safe wins likely regardless of what the data says: remove the write-on-read from the GET (move reconciliation to a scheduled job or run it at most once per minute using a cached timestamp), make the stale predicate index-friendly (compare stored ISO timestamps without `datetime()`), cache the monthly cap and quota scope checks in the isolate for 30 to 60 s, and back off polling (for example 4 s to 10 s, with a shared poll between the two components).
- Consider whether the user should move to the paid D1 plan. That is the user's decision; say what the data shows and let them choose.

## What was already changed (this branch)

Branch `claude/ai-routing-audit-642f3b` (see the PR):

- [module-policy-registry.ts](../lib/ai-routing/module-policy-registry.ts): the `competitor-intelligence` module policy now sets `allowFallbackModel: true`. Before, economy-tier tasks (page type, sentiment, dataset titles, file compare, feature relevance) could not fall back from Gemini's free tier to a paid model, because the economy tier disables fallback and `stricterRetryPolicy` only lets a call site tighten the policy. A rate limit or timeout on the free tier therefore failed the task. Cost is still bounded by the economy cap of $0.05. `ai-cost-lab` is unchanged at one attempt.
- [execution-controller.ts](../lib/ai-routing/execution-controller.ts): after an `authentication_failure`, that provider is skipped for the rest of the run (fallback and repair). This is a safeguard. The new test for it would pass without the change, since fallback already prefers a different provider.
- [tests/ai-routing.test.ts](../tests/ai-routing.test.ts): three tests added. `tests/ai-routing.test.ts` passed 46 of 46. The full `npm test` and `tsc` run had not reported a result when this was written; run them again.

## Findings from the audit (code reading only)

Routing architecture: `lib/ai-routing/` (router, candidate-selector, execution-planner, execution-controller, task-normalizer, output-validator, quota-advisor, model-registry, module-policy-registry), `lib/ai-providers/`, `lib/ai-telemetry/`. Entry point is `getServerAiRouter()` in [service.ts](../lib/ai-routing/service.ts), one router per workspace.

Not yet done, in priority order:

1. **Per-model database round trips per task** (items 3 to 5 above). Check quota once per scope instead of once per model, aggregate performance evidence in SQL over a 7 to 14 day window, and cache both with a short TTL. This is both a speed fix and, probably, a D1 read fix.
2. **Provider health is in-memory per isolate** ([provider-health.ts](../lib/ai-routing/provider-health.ts)). It resets when the isolate recycles and needs five failures in a row to mark a provider unavailable. Add a short cooldown after a `rate_limit` (60 to 120 s, in D1 or KV) so economy routing skips Gemini during it instead of failing a task to learn about the limit. Persisting an auth-failure flag until the key changes belongs here too.
3. **Scoring barely differentiates models.** OpenAI and Anthropic profiles are both built as `kind: "reasoning"` with identical baseline scores ([model-registry.ts](../lib/ai-routing/model-registry.ts)), so cost and latency decide and gpt-5-mini wins every high-tier task. Replace template baselines with measured validation pass rates per task kind and model from `ai_task_attempts`, or replace the weighted scoring with an explicit preference list per task kind.
4. **Performance evidence is credited per run, not per attempt.** A run whose primary failed and whose fallback succeeded counts as a success for the failed primary too. Count a success only on the attempt that passed validation.
5. **Retry policy ignores failure type.** `authentication_failure`, `request_rejected` and `refusal` are in `retryableFailureTypes`. Fallback to another provider is right for them; a repair attempt is not (repair is already limited to JSON, schema and module validation failures).
6. **Data to collect before tuning:** per task kind and model, the validation pass rate, fallback rate, cost and p50/p95 latency; how often economy tasks fail on the free tier (this was the main suspected error source); and how often each module uses each tier.

## Dashboards: visibility work to build

Current state: admin and member views live around `app/(rail)/dashboards/page.tsx` (284 lines), with data from `lib/cost-lab-data.ts`, `lib/ai-routing/usage-summary.ts`, `lib/d1-usage-repository.ts`, `lib/provider-credits.ts`, `lib/monthly-cap.ts` and the `usage_events` table. Read these before designing. Ask the user for screenshots of the current dashboards and for which questions they most want answered.

### Admin dashboard

- **More accessible charts**: scrollable (horizontal scroll or windowed time range) so long series stay readable, with **data labels** on points and bars, not hover only. Keyboard focus, text alternatives or a data table fallback, sufficient contrast in light and dark mode, and no information carried by colour alone.
- **Per-user consumption**: an option for the admin to see spend, tokens, call counts and failure/fallback rates for each workspace member, filterable by date range, module, provider and model, sortable, with export. Respect the existing rule that the cap guards pooled keys and a member's own key spend is separate (see `monthly-cap.ts` and `key_source` on `usage_events`). Check how users and workspaces are modelled (`lib/workspace/`) and whether usage rows are attributable to a user today; if not, adding attribution is part of the work and needs a migration (check migration numbering and the merge rules in the user's memory notes).
- Routing health: provider health, free-tier rate limit hits, fallback rate by module, cost per task kind, and the quota/cap state, so problems like the economy fallback gap are visible without reading code.
- Show D1 usage (rows read) if the Cloudflare API can supply it, given the incident above. Ask the user whether an API token for that is acceptable.

### Non-admin (member) dashboards

More informative than today: their own spend against their allowance, what they used it on (by module and task kind), recent runs with outcome and which model handled them, and plain-language reasons when a task fell back or failed. Never show other users' data or admin-only provider details.

## Constraints and cautions

- Do not merge or deploy without the user. The user runs the deploy workflow; explain why each deploy is needed (see the user's production deploy notes).
- Do not run load, test or probe scripts against the production database. The D1 daily read limit is the live constraint.
- Migrations: check numbering against `main` and other open branches before adding one; keep both sides when merging.
- Provider keys, tokens and workspace data are private. Do not paste them into issues, PRs or external services.
- Keep changes narrow and measured: for each performance change, record the before and after (rows read, latency, cost) in the PR.
