# Production render reliability

## Deployment contract

`npm run deploy:production` checks the production D1 migration ledger before building or uploading, then runs the production smoke checks after upload. A missing migration, failed ledger lookup, failed build, failed upload, or failed smoke returns a nonzero exit code. Deployment is complete only after smoke succeeds.

Review migration effects first. Apply approved migrations with Wrangler's migration runner so the ledger is updated transactionally. Do not manually stamp the ledger or rely on the numeric prefix alone: the repository currently contains two distinct `0015_*.sql` files and Wrangler tracks their full names.

The pre-deploy check is deliberately read-only; this avoids silently running historical data updates during an emergency code deployment. It satisfies the requirement that local migration files cannot get ahead of production unnoticed.

## Smoke configuration

Provide runner secrets through environment variables, never command arguments or committed files:

- `SMOKE_COOKIE`: an authorized test user's Cloudflare Access and Supabase session cookies. The email detail route requires a Supabase session belonging to the record owner.
- `SMOKE_ACCESS_CLIENT_ID` and `SMOKE_ACCESS_CLIENT_SECRET`: optional Access service-token headers if the existing Access policy permits them. They do not replace Supabase authentication.
- `SMOKE_COMPANY_ID`, `SMOKE_EVIDENCE_ID`, `SMOKE_EMAIL_ID`: existing, retained test records accessible to that user.

`npm run smoke:production` checks the hub, email sign-in, Settings, companies list, company detail, evidence detail, and email detail. It requires HTTP 200, HTML, and route-specific content. It rejects redirects, missing records, Cloudflare 1101 pages, and streamed error responses. It never prints response bodies or credentials. A browser session is also appropriate for manual verification, but login pages never count as coverage of protected detail routes.

## PR review rule

Every new external I/O dependency in an existing page or shared layout needs a local fallback and a regression test. Put both service construction and `await` inside the boundary. Catch only the optional operation; preserve failures of authentication, authorization, and essential page data. Unavailable advice must disappear, never become a fabricated zero-cost estimate. The checklist is in `.github/pull_request_template.md`.

The quota regression tests execute all five actual page functions with failing advisor initialization, rejected queries, and a real Miniflare D1 binding missing the new schema. They also render the actual cost-hint and Settings components with null data. Healthy advice remains covered.
