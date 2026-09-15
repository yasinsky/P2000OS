## Change

Describe the concrete problem and resulting behavior.

## Validation

Record relevant test, lint, typecheck, build, and production smoke results.

## Render and deployment reliability

- [ ] New external I/O in an existing page/layout render has a local try/catch and a safe fallback. Initialization and rejected promises are both covered; optional widgets cannot reject the whole page. Authentication/authorization failures still deny access.
- [ ] A regression exercises the actual page render with the new dependency failing (including a missing schema where relevant), and verifies primary content survives.
- [ ] New D1 migrations are reviewed and production's migration ledger is current before deployment. Never mark a migration applied without verifying its entire effect.
- [ ] Required runtime bindings remain present, including Supabase public configuration in the shared app shell.
- [ ] Production smoke checks cover the shared shell and all affected routes with authenticated, existing records. Login redirects, 404s, and error pages are failures. Deployment is incomplete until smoke passes.
