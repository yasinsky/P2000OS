# Production render reliability

## Deployment contract

`npm run deploy:production` checks the production D1 migration ledger before building or uploading, then runs the production smoke checks after upload. A missing migration, failed ledger lookup, failed build, failed upload, or failed smoke returns a nonzero exit code. Deployment is complete only after smoke succeeds.

Review migration effects first. Apply approved migrations with Wrangler's migration runner so the ledger is updated transactionally. Do not manually stamp the ledger or rely on the numeric prefix alone: the repository currently contains two distinct `0015_*.sql` files and Wrangler tracks their full names.

The pre-deploy check is deliberately read-only; this avoids silently running historical data updates during an emergency code deployment. It satisfies the requirement that local migration files cannot get ahead of production unnoticed.

## Smoke configuration

Provide runner secrets through environment variables, never command arguments or committed files:

- `SMOKE_COOKIE`: an authorized test user's Cloudflare Access session cookie. Supabase identity is derived from Cloudflare Access on every request; there is no separate Supabase session.
- `SMOKE_ACCESS_CLIENT_ID` and `SMOKE_ACCESS_CLIENT_SECRET`: optional Access service-token headers if the existing Access policy permits them.
- `SMOKE_COMPANY_ID`, `SMOKE_EVIDENCE_ID`: existing, retained test records accessible to that user.

`npm run smoke:production` checks the home redirect, Settings, Dataset Files, Market Signals Issue Center, companies list, company detail, and evidence detail. The home route must return HTTP 307 to the same-origin `/dataset`; that destination must then pass the page check. Page checks require HTTP 200, HTML, and route-specific content. They reject all other redirects (including login redirects), missing records, Cloudflare 1101 pages, and streamed error responses. The script never prints response bodies or credentials. A browser session is also appropriate for manual verification, but login pages never count as coverage of protected detail routes.

## PR review rule

Every new external I/O dependency in an existing page or shared layout needs a local failure boundary and a regression test. Put both service construction and `await` inside the boundary. Catch only the optional operation; preserve failures of authentication, authorization, and essential page data. Unavailable advice must not become a fabricated zero-cost estimate. In Settings, a quota failure retains an explicit unavailable/retry section rather than hiding limits; capture alias/sender/guide failures are independently recoverable and never unlock first-run setup. See [settings recovery](../README.md#settings-and-guide-delivery-recovery). The checklist is in `.github/pull_request_template.md`.

The quota regression tests execute all five actual page functions with failing advisor initialization, rejected queries, and a real Miniflare D1 binding missing the new schema. They also render the actual cost-hint and Settings components with null data. Healthy advice remains covered.

## 2026-09-15 incident evidence

- Reported incident: Ray `a3b91322edac1255`, 16:40:42 UTC.
- Remote migration listing confirmed both `0015_ai_quota_scopes.sql` and `0015_cost_lab_issue_deduplication.sql` pending.
- Signed-in `/settings` reproduced 1101 at 17:04:16 UTC, Ray `a3b9359e1e69b878`. Wrangler tail captured `outcome: exception`. Budget, exchange-rate, and app-shell reads succeeded. React production sanitization exposed only its generic Server Components error, with no underlying stack; the original Ray's D1 stack was not recovered.
- Applying only the quota migration restored that same Settings page, including real quota history, before any code deployment. All five affected page types then rendered successfully with existing production records.
- Tail also captured `/issues` reporting `D1_ERROR: no such table: issue_usage_events: SQLITE_ERROR`. The second migration was applied after explicit approval.
- Focused merge comparison found no changes to `service.ts`, `candidate-selector.ts`, or the five page files relative to the quota commit. The unsafe optional page reads were present in the feature commit itself.
- Local validation: 256 passing tests, ESLint, TypeScript, and production build. The real local D1 regression confirms advisor queries fail without the migration while the five page renders survive.
- Deployed fallback build: `8d8411e7-554f-4316-8436-f25a32d44efa` on `app.pmm.zone`. The migration gate passed before upload.
- Post-deploy tail confirmed `/settings` and `/competitive-intelligence/companies` returned HTTP 200, `outcome: ok`, with no exceptions on that exact version. Browser control then repeatedly timed out, including on fresh tabs. Company/evidence/email detail were verified after the quota migration but before the fallback deployment; their post-deploy checks remain outstanding.
- Unattended smoke credentials/record IDs are not configured in this session. This release used signed-in browser checks; configuring runner secrets is required for the new automatic `deploy:production` smoke step.
