## Change

Describe the concrete problem and resulting behavior.

## Acceptance criteria

List what must be true for this change to be done.

## Validation

Record relevant test, lint, typecheck, build, and production smoke results as exact command, result, and CI run link.

## Handoff (when another model or session continues this PR)

Branch, handoff commit SHA, done / in progress / not started, next action, and what not to touch. Format: `docs/multi-model-collaboration.md`.

## Render and deployment reliability

- [ ] New external I/O in an existing page/layout render has a local try/catch and a safe fallback. Initialization and rejected promises are both covered; optional widgets cannot reject the whole page. Authentication/authorization failures still deny access.
- [ ] A regression exercises the actual page render with the new dependency failing (including a missing schema where relevant), and verifies primary content survives.
- [ ] New D1 migrations are reviewed and production's migration ledger is current before deployment. Never mark a migration applied without verifying its entire effect.
- [ ] Required runtime bindings remain present, including Supabase public configuration in the shared app shell.
- [ ] Production smoke checks cover the shared shell and all affected routes with authenticated, existing records. Login redirects, 404s, and error pages are failures. Deployment is incomplete until smoke passes.

## UI and long-running work (when applicable)

- [ ] UI or task-clarity changes have a populated browser walkthrough, including reload/return, keyboard/focus and narrow layout. Untested coverage is labelled; unit tests are not usability or accessibility evidence.
- [ ] Long-running or state-changing work has recovery, idempotency, partial-failure handling and named destinations.
- [ ] Routine tests use deterministic local fixtures and mocks, not paid or live provider calls.
