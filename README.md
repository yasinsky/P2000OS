# AI Cost Lab

AI Cost Lab is an internal dashboard for tracking the usage and cost of AI-powered applications. Its first project is PMM OS, but ingestion is based on a small normalized event contract and has no PMM OS business logic.

The product is designed to answer six practical questions: how much was spent, what caused it, which provider/model/workflow is expensive, which rate and formula were used, how trustworthy each total is, and what is failing or missing.

## What is included

- Overview with USD and SEK totals, budget progress, forecast, source breakdowns, freshness and alerts.
- Searchable usage ledger with event-level calculation details and raw provider usage metadata.
- Cost breakdowns and cost per successful operation.
- Effective-dated provider and rate inventory.
- Fixed tools and subscriptions, with optional development-cost exclusion.
- Visible issue diagnostics and a component-level `/api/health` endpoint.
- API-key authenticated `POST /api/v1/usage-events` endpoint.
- Fixed-point cost calculation, rate selection, exchange conversion and unresolved-cost handling.
- Server-side PMM OS client helper in `client/cost-lab.ts`.
- Shared, policy-versioned AI Reasoning Router with deterministic model selection, bounded retries, task feedback, and Cost Lab attempt telemetry.
- D1 relational schema, migration, seed data, unit tests and an ingestion integration test.

## Local setup

Requirements: Node.js 22.13 or later and a package manager compatible with the included package manifest.

1. Copy `.env.example` to `.env.local` and replace `INGESTION_API_KEY` with a long random value.
2. Install dependencies.
3. Apply the migration in `drizzle/0000_glossy_juggernaut.sql` to the local D1 database.
4. Apply `drizzle/0002_ai_reasoning_router.sql` when using the shared AI router.
5. Apply `db/seed.sql` to create the PMM OS project, providers, models, and audited provider rates.
6. Add real exchange-rate, budget, and subscription records for the connected PMM OS workspace; the project does not install sample financial configuration.
7. Start the development server.
8. Use `scripts/seed.ts` only in a disposable local database when explicitly testing the ingestion path. Its generated events are demonstration data and are removed by the production cleanup migration.

The starter is configured for the Sites runtime and declares the logical D1 binding `DB` in `.openai/hosting.json`. When using Wrangler directly, run the migration and seed with its local D1 execute command against the configured database.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `INGESTION_API_KEY` | Yes | Server-only shared key for `POST /api/v1/usage-events` |
| `COST_LAB_URL` | Seed helper only | Base URL used by `scripts/seed.ts`; defaults to `http://localhost:3000` |
| `AI_ROUTER_API_KEY` | Router API only | Server-only key for `/api/v1/ai/tasks`; falls back to `INGESTION_API_KEY` |
| `COST_LAB_INGESTION_KEY` | Router telemetry only | Cost Lab key used for per-attempt reporting |
| `OPENAI_API_KEY` | OpenAI execution | Server-only credential; registers OpenAI and its default reasoning profile |
| `ANTHROPIC_API_KEY` | Anthropic execution | Server-only credential; registers Anthropic and its default reasoning profile |
| `OPENAI_MODEL`, `ANTHROPIC_MODEL` | Optional | Override the default `gpt-5-mini` and `claude-sonnet-4-5` model IDs |
| `AI_ROUTER_*` model variables | Router execution only | Environment-driven model IDs, cost inputs, and operational expectations |

Never place ingestion or provider keys in browser code. Local credentials belong
in ignored `.env.local`; hosted credentials belong in the Sites runtime settings.

See [AI Reasoning Router](docs/ai-reasoning-router.md) for module integration, policy behavior, provider extension points, feedback, diagnostics, and privacy boundaries.

## Database and seed process

The Sites deployment uses one Cloudflare D1 database because that is the platform-native persistent relational store. The schema mirrors a conventional PostgreSQL design and keeps database access behind a small repository boundary, so a Supabase/PostgreSQL adapter can replace D1 without changing the normalized event contract or calculation service.

The migration creates:

- `projects`
- `providers`
- `models`
- `rate_versions`
- `usage_events`
- `subscriptions`
- `exchange_rates`
- `budgets`
- `issues`

`db/seed.sql` creates project/provider/model reference data and audited rate rows. It intentionally does not create a sample budget, exchange rate, subscription, or usage total. `scripts/seed.ts` is limited to disposable local testing and calls the ingestion endpoint with generated examples.

## How calculations work

All money is stored as integer millionths of the currency unit. Ordinary floating-point values are never stored as financial totals.

Token components use:

```text
token quantity ÷ 1,000,000 × rate per million tokens
```

Fixed units use:

```text
quantity × per-unit rate
```

The centralized service returns component subtotals, total USD, total SEK, the exchange rate, a human-readable formula, warnings and calculation status. If SEK conversion is unavailable, the USD amount is retained and the conversion is marked unresolved.

## Rate versioning

Rates have `effective_from` and optional `effective_to` dates. Ingestion selects the newest version effective on or before the event timestamp. Historical usage keeps its `rate_version_id`; editing a price should create a new rate version instead of overwriting history.

Each rate also records source URL or note, source type, last verification date and status. Active seeded model rates are verified against their official provider pricing pages. Plan-dependent Firecrawl pricing remains a draft until an audited effective unit cost is entered.

## PMM OS integration

Use `createCostLabClient` from `client/cost-lab.ts` in server-side PMM OS code:

```ts
const costLab = createCostLabClient({
  endpoint: process.env.COST_LAB_URL!,
  apiKey: process.env.COST_LAB_INGESTION_KEY!,
  timeoutMs: 2_000,
  retries: 1,
});

void costLab.trackUsage({
  project: "pmm-os",
  module: "competitor-intelligence",
  workflow: "daily-competitor-scan",
  task: "classify-page-change",
  provider: "openai",
  model: response.model,
  usage: response.usage,
  status: "success",
  latencyMs,
  traceId,
});
```

Tracking is intentionally best-effort from the PMM OS user's perspective: it has a short timeout, one limited retry, structured failure logging and a clear result. A tracking failure does not throw into or fail the main PMM OS operation.

Example API request:

```http
POST /api/v1/usage-events
Content-Type: application/json
X-API-Key: <server-only-key>
```

The response contains `event_id`, `calculation_status` and `duplicate`.

## Inspecting failures

Start with the Issues page. It shows the likely cause, affected provider/workflow/event, suggested action and expandable technical details. Open the affected event to inspect its normalized fields, warnings, rate and calculation formula. `/api/health` provides component-level machine-readable status. Structured server logs include request ID, trace ID, route, provider, model, workflow, status and error code, but never API keys, prompts or outputs.

## Tests

The test suite covers:

- payload validation;
- ingestion authentication;
- duplicate detection;
- effective-date rate selection;
- token and fixed-unit calculations;
- USD-to-SEK conversion;
- missing-rate and unknown-model behavior;
- issue creation;
- an integration path from ingestion through rate lookup, calculation and storage to a dashboard-ready row.

Run the test script from `package.json`.

## Known limitations

- The deployed Sites build uses D1 rather than PostgreSQL/Supabase.
- Dashboard authentication is provided by the private Sites access policy; there is no app-owned role system.
- Provider invoice reconciliation is not implemented.
- Exchange rates and most provider rates are entered or verified manually.
- Alert delivery is in-app only.
- The month-end forecast is a simple run-rate projection.
- Provider imports are not scheduled in this MVP.
- Prompt and response bodies are not stored.

## Sensible next improvements

1. Add a Supabase/PostgreSQL repository adapter if the product moves off Sites or needs external SQL access.
2. Add scheduled, reviewable exchange-rate and provider-rate imports.
3. Add provider-reported cost imports while keeping estimated and confirmed totals separate.
4. Persist editable dashboard settings and issue status changes through authenticated server actions.
5. Add richer trend comparison and configurable workflow cost expectations.
