# AI Cost Lab data review

## Short answer

The current MVP is a hybrid:

- The usage ingestion API can accept and store real events in the local D1 database.
- The Usage table can read those stored events, but it appends them to demo records.
- Most other screens display seeded or hard-coded demonstration values, not live provider billing data.
- No provider pricing, exchange-rate, invoice, or usage importer runs automatically.

Do not treat the dashboard totals as actual company spend until the pages have been moved from `lib/seed-data.ts` and inline constants to database queries, and the source records have been verified.

## Data map

| Area | Current source | Status now | Where to update |
| --- | --- | --- | --- |
| Usage ingestion | `POST /api/v1/usage-events` → local D1 | Real-capable when an application posts real normalized events | `app/api/v1/usage-events/route.ts`, `lib/usage-schema.ts`, and the sending app |
| Usage table | Local D1 `GET` plus demo events | Mixed; database events are appended to 61 demo records | `components/usage-table.tsx` and `app/usage/page.tsx` |
| Overview totals, budget, forecast, charts | `lib/seed-data.ts` | Demo only | Replace imports in `app/page.tsx` with database queries |
| Usage detail pages | `lib/seed-data.ts` | Demo only; newly ingested IDs do not have a database-backed detail page | Replace lookup in `app/usage/[id]/page.tsx` |
| Provider/model prices shown in UI | `lib/seed-data.ts` | Manual demonstration rates | `lib/seed-data.ts` for the UI; `drizzle/0001_seed_reference_data.sql` for ingestion calculations |
| Rates used by ingestion calculations | D1 `rate_versions` | Manual seeded reference rates | Add a new effective-dated row in `rate_versions`; do not overwrite historical rows |
| USD/SEK exchange rate used by ingestion | D1 `exchange_rates` | Manual seeded value: 9.42, effective 2026-07-16 | Add a new row to `exchange_rates` |
| USD/SEK exchange rate shown on screens | `lib/seed-data.ts` and inline form default | Demo/manual | `lib/seed-data.ts`, `components/settings-form.tsx`, then replace with database settings |
| Subscriptions/tools | `lib/seed-data.ts` and inline page totals | Demo only | `lib/seed-data.ts`, `app/tools/page.tsx`, and later query `subscriptions` |
| Budget | `lib/seed-data.ts` and inline `$100` copy | Demo only | `lib/seed-data.ts`, `app/page.tsx`, `components/settings-form.tsx`, and later query `budgets` |
| Issues page | `lib/seed-data.ts` plus inline metric text | Demo only | `lib/seed-data.ts` and `app/issues/page.tsx`; ingestion-created issues are currently not queried here |
| Health endpoint | Database check is live; exchange/import/job messages are constants | Mixed | `app/api/health/route.ts` |
| Cost breakdown page | Seed total plus inline breakdown/confirmed values | Demo only | `app/costs/page.tsx` and `components/cost-explorer.tsx` |
| Settings form | Unpersisted HTML defaults | Demo only; changes are not saved | `components/settings-form.tsx` |

## The two separate seed sources

The app currently duplicates reference data in two places for two different paths:

1. `lib/seed-data.ts` feeds the React pages directly. Editing it changes what most screens display.
2. `drizzle/0001_seed_reference_data.sql` seeds the local D1 tables used by ingestion and rate selection. Editing it changes calculation inputs only after rebuilding/reseeding a fresh database or applying a new migration.

`db/seed.sql` is an older duplicate of the same database reference seed. Prefer the numbered Drizzle migration for repeatable setup, and consolidate or remove `db/seed.sql` in a future cleanup to prevent drift.

## How actual usage enters the app

```text
PMM OS or another server
  → POST /api/v1/usage-events with X-API-Key
  → validate normalized payload
  → select model rate effective at the event timestamp
  → select USD/SEK rate effective on the event date
  → calculate fixed-point cost
  → store usage event in local D1
  → create an issue if the rate/model cannot be resolved
```

The helper intended for PMM OS is `client/cost-lab.ts`. The API key must remain server-side. The current application stores normalized usage metadata and calculated estimates; it does not fetch provider invoices or confirm that estimates equal billed totals.

## Files to review first

1. `app/page.tsx` — overview composition and inline dashboard claims.
2. `lib/seed-data.ts` — most visible demo values.
3. `app/api/v1/usage-events/route.ts` — real ingestion and database read path.
4. `lib/ingestion-service.ts` — rate selection, cost calculation, duplicate handling, and issue creation.
5. `lib/cost-calculation.ts` — fixed-point cost formulas.
6. `db/schema.ts` — database model.
7. `drizzle/0000_glossy_juggernaut.sql` and `drizzle/0001_seed_reference_data.sql` — schema and local reference seed.
8. `components/usage-table.tsx` — where database and demo usage are currently mixed.

## Recommended path to production-quality data

1. Query D1 from every summary, detail, provider, subscription, budget, and issue page.
2. Stop appending demo events once real data mode is enabled; keep demo data behind an explicit demo flag.
3. Add scheduled, reviewable imports for provider prices and USD/SEK rates.
4. Import provider-reported costs or invoices separately from calculated estimates.
5. Persist settings, subscription edits, rate changes, and issue actions.
6. Add authentication before hosting beyond the local machine.
