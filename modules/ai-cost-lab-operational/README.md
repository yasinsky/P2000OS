# AI Cost Lab

AI Cost Lab is an internal dashboard for tracking the usage and cost of AI-powered applications. Its first project is PMM OS, but ingestion is based on a small normalized event contract and has no PMM OS business logic.

This checkout is the **local-only review copy**. It no longer contains the OpenAI Sites hosting manifest or Sites build-packaging plugin. Runtime data is stored in a project-local Cloudflare D1/SQLite database under the ignored `.wrangler/` directory.

Before treating any number as current, read [DATA_REVIEW.md](./DATA_REVIEW.md). It identifies every live, demo, manual, and hard-coded data path in the current MVP.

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
- D1 relational schema, migration, seed data, unit tests and an ingestion integration test.

## Local setup

Requirements: Node.js 22.13 or later and npm.

```bash
cp .env.example .env.local
npm ci
npm run db:setup:local
npm run dev
```

Open `http://localhost:3000`. To add the demo usage records to the local database through the real ingestion endpoint, keep the server running and run `npm run seed:usage` in another terminal.

The local database binding is configured in `wrangler.jsonc` and `vite.config.ts`. Nothing in the local start or build commands deploys the app.

On the review Mac, you can also double-click `start-local.command`. It uses the project-local Node runtime, prepares missing dependencies/database state when needed, and starts the server without publishing anything.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `INGESTION_API_KEY` | Yes | Server-only shared key for `POST /api/v1/usage-events` |
| `COST_LAB_URL` | Seed helper only | Base URL used by `scripts/seed.ts`; defaults to `http://localhost:3000` |

Never place the ingestion key in browser code. Provider credentials, if added later, must also remain server-only.

## Database and seed process

The local copy uses one project-local Cloudflare D1 database. D1 is SQLite-compatible, and its local files remain under `.wrangler/`. The schema mirrors a conventional PostgreSQL design and keeps database access behind a small repository boundary, so a Supabase/PostgreSQL adapter can replace D1 without changing the normalized event contract or calculation service.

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

`drizzle/0001_seed_reference_data.sql` creates reference data. `scripts/seed.ts` then calls the ingestion endpoint with 30 days of successful, failed, duplicate, missing-currency and unknown-model examples. These are demonstrations, not imported provider billing records. Seeding through ingestion deliberately exercises validation, rate lookup, calculation, storage and issue creation.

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

Each rate also records source URL or note, source type, last verification date and status. The seeded rates are product demonstration data and must be verified against the provider before production use.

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

- The local build uses D1 rather than PostgreSQL/Supabase.
- The local review copy has no dashboard authentication or app-owned role system. Do not expose it publicly without adding authentication.
- Most dashboard summary screens still render demonstration data from `lib/seed-data.ts`; see `DATA_REVIEW.md`.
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
