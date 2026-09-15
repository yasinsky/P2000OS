Implementation prompt: Phase 0 + Phase 1 — Market Signals relabel & Cost Lab dashboard removal
Phase 0 — Locked decisions (context, not action items)
Email preview: keep the existing Phase 4 safe-preview system as-is (Safe visual record works). The Delivery-record artifact bug is tracked separately and parked — don't touch preview code in this phase.
Cost Lab: cut the dashboard/nav surface only. Keep ai-routing, cost-calculation.ts, rate-selection.ts, and all ai_task_attempts/budgets telemetry writes intact — the Quota Advisor phase adds inline + Settings UI on top of this later.
Route rename: relabel only — /competitive-intelligence paths stay unchanged in this phase.
Phase 1 scope
1. Rename ComPete → Market Signals (labels only)
Files: app-shell.tsx, page.tsx.

In app-shell.tsx: change the competitive branch's moduleName/moduleTagline values from "ComPete" / "Signals, explained." to "Market Signals" / an updated tagline. Don't change moduleHref or any route string.
In page.tsx: change the module card title from "Competitor Intelligence" to "Market Signals" and update its copy. Don't change the href="/competitive-intelligence" target.
Grep for remaining user-visible "ComPete" strings across app, components, docs and relabel each. Leave internal identifiers (competitiveNavigation, CompetitiveIntelligenceTaskBar, API paths) untouched — that's a separate, purely internal rename with no user-facing value; don't bundle it in here.
2. Remove the Cost Lab dashboard surface
Files: app-shell.tsx, page.tsx, route trees ai-cost-center, usage, costs, tools (confirm the exact providers-route directory name during implementation), plus dashboard-only components (cost-date-filters.tsx, cost-explorer.tsx, cost-lab-issue-resolution.tsx, tool-costs.tsx, usage-table.tsx — verify each isn't reused elsewhere first).

Delete the costNavigation array and its rendering branch in app-shell.tsx; delete the Cost Lab module tile in page.tsx; delete the listed route directories.
Do not delete: lib/ai-routing/*, cost-calculation.ts, rate-selection.ts, cost-lab-data.ts, cost-lab-metrics.ts, cost-lab-telemetry-status.ts, the budgets/ai_task_attempts/ai_task_runs tables, or /api/v1/usage-events — load-bearing for router enforcement and the future Quota Advisor.
Keep settings-form.tsx's cost/budget sections in place for now; relocating them into Market Signals Settings is Quota Advisor scope, not this phase.
3. Fold Email Intake into Market Signals as a tab
Files: app-shell.tsx, app/email-intake/*, app/competitive-intelligence/*.

Remove the separate emailIntake branch/emailIntakeNavigation as its own top-level module; add an "Email Intake" entry to competitiveNavigation pointing at the existing /email-intake routes — a navigation change, not a page relocation.
Update the shell's module-detection logic so /email-intake/* renders under the Market Signals shell (nav, status chip, task bar).
Don't touch lib/email-intake/*, Supabase functions, or /api/v1/email-intake/* — capture/parsing/preservation are unaffected.
4. Update the module picker
File: page.tsx. One available tile (Market Signals, absorbing Email Intake + retiring the Cost Lab tile). Planned tiles become Personas + CJM; drop Pricing/Changelog/Battlecards.

Verification
npm run build / npm run lint pass; /competitive-intelligence shows Market Signals branding + an Email Intake nav entry; /email-intake/* still works under the same shell; /ai-cost-center, /usage, /costs, /tools return 404; existing router/cost tests still pass unchanged.
Don't write a release-note entry (repo docs, in-app pages, or Notion) until this is actually committed — per the repo's own rule, released entries require a verified commit, not planned work.
Non-goals
No Framework Management, no Quota Advisor UI, no Delivery-record fix, no /market-signals path rename in this pass.