## 26 October 2026 · Current workspace reconciliation

**Status:** source changes locally verified; no deployment asserted. Current navigation and A01-A14 delivery are documented in the [implementation summary](ui-ux-implementation-summary-2026-10-26.md); [Notion content](notion-ui-ux-update-2026-10-26.md) is prepared, not published.

- **What changed:** Dataset -> Exploration -> reviewed Context is the primary workflow; Regulators is in Dataset, capture enters Files, cost/routing visibility is in Dashboards, and the root no longer opens a module picker. Scope/reset, review/readiness/recovery, persona correction, positioning meaning, accessible inspection and dashboard coverage are connected.
- **Why:** earlier module/navigation and email-inbox descriptions no longer described the running source, and users could not reliably follow evidence into decisions.
- **Goal and user value:** one inspectable path from preserved source to reviewed knowledge, with truthful coverage and explicit recovery.

The dated entries below preserve their original implementation/deployment evidence; they are not the current navigation specification.

## 15 September 2026 · Market Signals workspace consolidation

**Source baseline:** [commit `14e06bd`](https://github.com/yasinsky/P2000OS/commit/14e06bd7b08f6d5f1741ad37dccdad55fe8023c3) — Consolidate PMM modules under Market Signals.
**Status:** committed, locally verified, and merged via [pull request #28](https://github.com/yasinsky/P2000OS/pull/28) on 15 September 2026. Deployment is not verified.

### What changed
- Renamed ComPete and the Competitor Intelligence module card to Market Signals while retaining all `/competitive-intelligence` routes and internal identifiers.
- Integrated Email Intake into the Market Signals navigation, status chip, and task bar. Inbox, Evidence, Issues, and Settings remain accessible on their existing email routes.
- Removed the Cost Lab tile, navigation, dashboards at `/ai-cost-center`, `/usage`, `/costs`, `/providers`, `/tools`, and `/issues`, and five unused dashboard components.
- Simplified the picker to one available module, Market Signals, with Personas and CJM planned.
- Updated production smoke coverage to use the surviving Market Signals Issue Center.

### Why it was done
Market monitoring and preserved email evidence belong in one workspace. Retiring the separate cost dashboard simplifies navigation while retaining the infrastructure needed for cost enforcement and future product work.

### Goal and user value
Users can move between market intelligence and email evidence through one module, with a clearer module picker and continuous task visibility.

### Verification and release boundary
- Build and lint passed; all 256 existing tests passed. The subsequent smoke-route adjustment passed both focused smoke tests.
- Local HTTP checks returned 200 for the hub and Market Signals overview, and 404 for all six retired dashboard routes.
- Unauthenticated email routes retained their sign-in redirects and rendered Market Signals branding and email tabs. Authenticated email flows and production smoke were not exercised.
- AI routing, cost calculation, rate selection, cost data/metrics/telemetry helpers, budgets and task telemetry tables/writes, usage-event APIs, and existing cost/budget settings remain intact.
- Email capture, parsing, preservation, Supabase functions, APIs, and Phase 4 safe previews are unchanged. The Delivery-record artifact fix remains parked.
- This change adds no Framework Management or Quota Advisor UI and does not rename paths to `/market-signals`.
