# AI Reasoning Router

The AI Reasoning Router is shared, server-side PMM OS infrastructure for choosing and invoking AI models. Modules submit explicit tasks; the router normalizes the request, enforces hard policy, deterministically scores eligible models, fixes a bounded execution plan, validates output, records evidence, reports usage to AI Cost Lab, and accepts task-level feedback.

It deliberately is not an autonomous agent framework. It does not invent workflow steps, ask an LLM to choose a model, run model debates, optimize prompts, import rates, store prompts or full outputs, or add a dashboard.

## Request contract

Import `AiTaskRequest`, `AiTaskResult`, and the shared service from `lib/ai-routing`. Required fields are `taskId`, `moduleId`, `taskKind`, `input`, and non-empty `instructions`. Common defaults are:

- project: `pmm-os`
- quality: `standard`, unless a module policy defines another default
- latency: `normal`
- sensitivity: `internal`
- format: `structured` when a schema is supplied, otherwise `text`
- input token estimate: serialized input length divided by four
- output estimate, cost ceiling, latency ceiling, and retry policy: the selected quality-tier policy

An invalid request is rejected before provider invocation. Task and workflow cost ceilings are both enforced. A module may make policy stricter but cannot broaden global privacy, cost, or retry limits. Competitive Intelligence has an explicit three-total-attempt allowance inside the global hard ceiling of three; unrelated modules retain their lower tier defaults.

```ts
const result = await aiRouter.execute({
  taskId: crypto.randomUUID(),
  moduleId: "competitor-intelligence",
  taskKind: "extraction",
  input: sourceDocument,
  instructions: "Extract material competitor product and positioning changes.",
  outputFormat: "structured",
  outputSchema: competitorSignalSchema,
  qualityTier: "standard",
  latencyPreference: "normal",
  dataSensitivity: "public",
  requiresJsonSchema: true,
  maxCostUsd: 0.05,
});
```

Each explicit workflow step should be a separate request. `workflowContext` can carry the workflow ID, step metadata, cumulative spend, and a workflow ceiling. The router never creates additional steps.

## Registry and provider adapters

`ModelProfile` is effective-dated and provider-agnostic. Profiles own routing capabilities, data policy, operational expectations, cost estimates, and baseline quality scores. `StaticModelRegistry` is the first implementation of the `ModelRegistry` interface; a database-backed implementation can replace it later.

`createConfiguredModelProfiles` reads model IDs from server-only variables. Supported profile prefixes are `FAST`, `BALANCED`, `REASONING`, `STRUCTURED`, and `EMBEDDING`. For example:

```text
AI_ROUTER_FAST_PROVIDER=<adapter provider ID>
AI_ROUTER_FAST_MODEL=<provider model ID>
AI_ROUTER_FAST_INPUT_USD_PER_MILLION=<audited rate>
AI_ROUTER_FAST_CACHED_INPUT_USD_PER_MILLION=<audited rate>
AI_ROUTER_FAST_OUTPUT_USD_PER_MILLION=<audited rate>
AI_ROUTER_FAST_EXPECTED_LATENCY_MS=<measured expectation>
```

Cost rates are required for a budgeted task. A configured model without rates is excluded with `COST_ESTIMATE_UNAVAILABLE`. The sample profiles have placeholder economics and are disabled in production. `AI_ROUTER_ENABLE_MOCK_PROVIDER=true` is for local development only.

Production adapters are included for OpenAI's Responses API and Anthropic's
Messages API. Setting `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` registers the
corresponding adapter and a reasoning-capable default model profile. Defaults
are `gpt-5-mini` and `claude-sonnet-4-5`; override them with `OPENAI_MODEL` and
`ANTHROPIC_MODEL`. A custom model also needs audited cost overrides so budget
eligibility remains deterministic.

Both adapters keep credentials server-only, apply request deadlines, normalize
usage and provider request IDs, use native JSON Schema output when a task
supplies a schema, and return errors through the router's bounded retry/fallback
path. OpenAI requests use `store: false`. Provider health checks use model
metadata endpoints and do not generate billable model output.

`store: false` prevents Responses API application-state storage, but it is not
an assertion that the organization or project has Zero Data Retention. OpenAI's
[data-controls documentation](https://developers.openai.com/api/docs/guides/your-data#data-retention-controls-for-abuse-monitoring)
documents the separate account-level approval and configuration required for
Zero Data Retention or Modified Abuse Monitoring.

## Confidential-provider approval

Every `confidential` or `restricted` task requires each provider candidate to
carry a complete confidential-data approval. This global hard rule prevents a
future module from bypassing the boundary. Email Intake additionally has an
explicit module policy limiting it to `summarization` and `reasoning`. Approval
is evaluated before scoring and execution, so an unapproved provider cannot
become either the primary model or a fallback.

Provider profiles fail closed. An API key or `store: false` does not approve a
provider. All of the following server-only values are required before the
corresponding provider profile is eligible for confidential data:

```text
OPENAI_CONFIDENTIAL_DATA_APPROVED=true
OPENAI_DATA_RETENTION_MODE=<provider_default|modified_abuse_monitoring|zero_data_retention|contractual>
OPENAI_CONFIDENTIAL_DATA_APPROVAL_REF=<reviewed ADR, ticket, or vendor-record ID>
OPENAI_DATA_REGION=<approved project/account region, when applicable>
```

Anthropic uses the same suffixes with `ANTHROPIC_`; environment-driven custom
profiles use `AI_ROUTER_<PROFILE>_`. Approval is created only when the boolean is
exactly `true`, the retention mode is recognized, and the reference is non-empty.
Partial or misspelled configuration remains unapproved.

The referenced decision record is the human-controlled evidence. It must name
the exact provider account/project and model scope, accepted retention mode and
region, DPA or equivalent contractual basis, user disclosure/consent basis, data
owner, approver, approval date, and review trigger. Do not place contract text or
secrets in environment variables. Selecting `provider_default` means its known
retention has been explicitly accepted; it is not equivalent to zero retention.

When no profile is approved, Email Intake summaries and chat return an unresolved
result without invoking a provider. Public Competitive Intelligence and other
module tasks retain their existing routing behavior.

Provider-specific API behavior belongs in a class implementing
`ModelProviderAdapter`. To add another provider:

1. Implement `providerId`, `invoke`, and optionally `healthCheck`.
2. Translate the normalized invocation request to the provider SDK without logging credentials, input, or output.
3. Return normalized status, token usage, cost, latency, and provider request ID.
4. Register the adapter in `ProviderAdapterRegistry`.
5. Add effective model profiles whose `providerId` exactly matches the adapter.
6. Add deterministic adapter and routing tests.

`DeterministicMockProvider` continues to exercise the complete path without paid
calls when `AI_ROUTER_ENABLE_MOCK_PROVIDER=true`.

## Policy, filtering, and scoring

New runs store policy version `2.3.0`. Historical records retain their original version when policy changes later.

Hard rules run before scoring and cannot be overridden. They cover disabled or ineffective models, global/module/task exclusions, missing adapters, task/capability mismatch, tools, vision, JSON Schema, citations, context and output limits, sensitivity policy, required confidential-provider approval, missing or excessive cost estimates, workflow budget, latency, and unavailable providers.

Eligible candidates receive normalized component scores for capability, expected quality, historical success, structured output, cost, latency, operational reliability, preferences, and optional exploration. The weighted calculation is deterministic; ties resolve by estimated cost and stable provider/model ID. Exploration is off by default and disabled for critical, private, or tight-latency tasks.

Quality tiers cap behavior:

- `economy`: one attempt, cost and speed weighted strongly, no automatic escalation
- `standard`: up to two attempts by default; Competitive Intelligence may use three total attempts
- `high`: up to two attempts with stronger quality/reliability weighting
- `critical`: up to three attempts and two distinct models, with no exploration or unbounded loop

## Execution, validation, and failure semantics

The plan fixes the primary model and fallback order before the first invocation. The highest-scoring eligible model remains primary; the first fallback prefers a different provider when one is eligible, then preserves score order within the remaining candidates. This prevents a second model profile from the same failing provider from displacing the cross-provider backup. The controller enforces a hard maximum of three total attempts, plus per-model, distinct-model, cumulative-cost, and cumulative-latency limits. Same-model retry is allowed only for timeout, rate limit, or temporary provider/server failure. Authentication/authorization failure, deterministic request rejection, refusal, invalid provider response, and repeated non-transient failure move directly to the planned fallback when eligible. JSON/schema repair or a token-limit-specific bounded adjustment is allowed only when the existing output is substantively usable.

Validation order is provider status, parsing, non-empty content, a practical JSON Schema subset, required fields, deterministic length/value/citation rules, and registered custom validators. Failures normalize to timeout, rate limit, temporary provider failure, authentication failure, request rejection, refusal, incomplete/token-limited output, invalid provider response, invalid JSON, schema failure, or deterministic module validation. Semantic validation has an explicit quality-and-budget gate, but no model-based semantic validator is registered. Unsupported or exhausted tasks return `unresolved` with stable public failure semantics.

## Persistence and feedback

Migration `drizzle/0002_ai_reasoning_router.sql` adds:

- `ai_task_runs`: normalized constraints, candidates, plan, policy version, selection, totals, and final status
- `ai_task_attempts`: attempt type, score, reason, usage, cost, latency, provider status, validation, and failure category
- `ai_task_feedback`: bounded comments, outcome, scores, reason codes, and safe metadata

Model performance is derived from those tables rather than duplicated. Evidence is grouped conservatively by model, module, task kind, output format, and quality tier. Success observations are shrunk toward the registry reliability prior with strength 20. Adjustments are capped at +0.15 and -0.20 and decay with age; one or two reviews cannot dominate a baseline. Feedback changes ranking only, never hard eligibility.

Migration `0006_competitive_intelligence_reliability.sql` extends each attempt with a sanitized provider error code, bounded safe message, safe provider request ID, response category, and validation category. Migration `0007_cost_lab_internal_telemetry.sql` idempotently reconciles those durable attempts into the Cost Lab ledger without rewriting either ledger. Credentials, prompts, evidence bodies, raw provider errors, and full outputs are never stored in these fields or copied into Cost Lab metadata.

```ts
await aiRouter.submitFeedback({
  taskId: result.taskId,
  feedbackToken: result.feedbackToken!,
  moduleId: "competitor-intelligence",
  outcome: "accepted_with_edits",
  scores: {
    correctness: 4,
    completeness: 3,
    usefulness: 4,
    formatCompliance: 5,
  },
  reasonCodes: ["missed_key_signal"],
});
```

The feedback token is stored only as a SHA-256 digest. Comments are capped at 1,000 characters and are only stored when the module explicitly supplies them.

## AI Cost Lab and privacy

Every provider attempt is first written to `ai_task_attempts`, then emits one normalized event through the in-process D1 Cost Lab sink. The stable external event ID is `{taskId}:{attemptNumber}:{attemptType}` and the usage timestamp is the attempt completion time. Provider success plus deterministic validation maps to `success`; provider success with failed validation maps to `partial`; provider error, timeout, or invalid response maps to `failed`.

The internal sink calls the shared `ingestUsageEvent()` path directly and never calls back into the hosted application. It does not depend on a Cost Lab URL or ingestion key. The authenticated HTTP client and `POST /api/v1/usage-events` remain available only for separate external producers. Metadata includes task/module/workflow IDs, task kind, quality tier, attempt number and type, policy version, reason code, validation outcome, and retry/fallback reason. Usage, locally estimated cost, provider-reported cost, provider/model, latency, and request ID are reported.

Cost sources remain distinct: `estimated` is calculated locally from an effective rate, `provider-reported` is supplied by a provider but not invoice-reconciled, and `confirmed` is reserved for billing reconciliation. Cached input and uncached input are normalized separately and charged once each.

Prompts, task input, chain-of-thought, raw provider errors, and complete outputs are never placed in Cost Lab metadata. A telemetry failure produces `TELEMETRY_WRITE_FAILED` diagnostics and never changes the module’s task result.

Routing explanations contain task characteristics, hard exclusions, component scores, selected model, fallback order, actual attempts, validation outcomes, totals, and feedback. They contain no prompt, input, output, or hidden reasoning.

## APIs and diagnostics

The primary integration is the `AiReasoningRouter` service. Internal routes are available where an HTTP boundary is needed:

```text
POST /api/v1/ai/tasks
POST /api/v1/ai/tasks/:taskId/feedback
GET  /api/v1/ai/tasks/:taskId/routing
```

They require `AI_ROUTER_API_KEY`, falling back to `INGESTION_API_KEY`. Provider credentials never reach browser code. The `/api/health` response includes policy version, configured models, adapter health checks, rolling health evidence, and a separate `cost_lab_telemetry` component. That component compares durable attempts with normalized stable IDs and becomes degraded for any unexplained gap. External ingestion readiness is reported separately from D1 reachability.

Historical or deliberately introduced gaps can be repaired idempotently with authenticated:

```text
POST /api/v1/usage-events/reconcile-router-attempts
```

Inspect a decision with:

```text
npm run ai-routing:explain -- <task-id>
```

Set `PMM_OS_URL` for a non-local server and `AI_ROUTER_API_KEY` or `INGESTION_API_KEY` for authentication.

## Known limitations

- The included OpenAI and Anthropic adapters currently accept text/JSON task
  input. Their model profiles do not advertise vision, citations, or tool use
  until those normalized request contracts are implemented.
- The JSON Schema validator intentionally implements the common object/array/type/required/enum/length subset, not the entire specification.
- Semantic model validation is gated but not executed until a separately budgeted validator service is registered.
- Provider health is a lightweight per-Worker rolling window. Historical performance remains in D1, but the transient health window is not a global circuit breaker.
- The typed registry is file/environment driven; database-backed model management is only an extension point.
- D1 performance aggregation is intentionally simple and bounded to recent matching rows.
