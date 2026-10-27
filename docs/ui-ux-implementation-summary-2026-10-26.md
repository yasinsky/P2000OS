# UI/UX audit implementation summary: A01-A14

## Status and scope

All fourteen agreed audit actions are implemented in source on `audit/ui-ux-app-flows`. This is a local implementation/verification report, **not production deployment acceptance**. A13 and A14 remain working-tree changes at this report's preparation; no commit or deployment was made for this request. Earlier action evidence is retained in the [original audit](ui-ux-audit-2026-10-26.md#implementation-progress).

Notion access was unavailable. The user chose a [Notion-ready update](notion-ui-ux-update-2026-10-26.md) for manual publication. **Notion has not been published or independently reconciled against its live contents.**

Completing the agreed actions does not imply a feature-complete product, exhaustive accessibility certification, or that every original production observation has been re-tested against a new deployment.

## The connected end-state flow

1. **Dataset: collect and prepare.** Files, Companies, Sources, Personas and Regulators live together. Captured emails have an arrival-to-review/import handoff. Preserve original sources; inspect preparation status and optionally request/apply title assistance. Manual review never silently starts AI.
2. **Exploration: read and fill gaps.** Evidence and derived Statements retain their source links. Inspect the exact bounded reading input; request an answer, summary, comparison or supporting Statements. A missing fact can trigger a separately approved public search; search results are leads until reviewed capture, not evidence by themselves.
3. **Review: decide what becomes knowledge.** Candidate profile facts, Signals and dates remain proposals. Accept, edit or reject with provenance; follow exact review/recovery links rather than a generic activity table. An unknown read/provider outcome remains visible, not empty or successful-looking.
4. **Context: interpret over time.** Accepted dated events enter the Timeline with precision, source citations and correct focus/filters. Regulatory context is independently visible across company scope. Positioning axes preserve meaning through a confirmed reset; reviewed outputs disclose readiness and source gaps.
5. **Operate and recover.** Dashboards names what happened, for whom and when, with truthful coverage. Settings recovers independent read failures and distinguishes guide acceptance from delivery. Mobile/keyboard users can inspect files and every daily spend value without hover.

## Changes by action

| Action | What changed | Function and end state |
| --- | --- | --- |
| A01 | Removed Competitors-only; All/subset/Reset to all; legacy URL migration; source/filter reconciliation; working-context links. | Scope broadens predictably, deliberate local restrictions stay visible, and details/returns do not silently discard the user's context. |
| A02 | Scoped queries before limits; counted pages; explicit 120-Statement AI selection, omissions and server revalidation. | Displayed/retrieved/read coverage is inspectable rather than implying exhaustive analysis. |
| A03 | Regulators moved into Dataset; compact mobile primary navigation and More; compatibility redirect. | Regulatory management has one home without a competing rail item or reset of existing records/schedules. |
| A04 | Removed aggregate market-dossier action/API. | Context is the live knowledge surface; individual company dossiers and stakeholder Markdown remain. No alternative divergent Timeline export. |
| A05 | Preview/confirm captured-email import; inspectable preparation/review/status; deterministic manual review; optional applied title assistance. | Users distinguish preserved source, readable text and finished intelligence, and know exactly when AI or persistence occurs. |
| A06 | Explicit public gap search, reviewed capture and cited reading modes/Statement selection. | Missing knowledge can be collected without silently searching, treating provider summaries as evidence, or changing immutable sources. |
| A07 | Opt-in chat Timeline candidates, source-backed date precision, persisted review and exact accepted-event links. | Text becomes a Timeline event only through explicit review; missing dates remain unresolved and partial failures do not rerun successful organisations. |
| A08 | Connected regulator sources, Statements, accepted Signals and Timeline events; separate market-context visibility; bidirectional citations. | The same regulatory material can inform comparisons without being duplicated into each competitor or hidden by company selection. |
| A09 | Connected setup/readiness/review/recovery and source-backed brief/support links; exact operation destinations and visible unavailable activity. | Users can distinguish unfinished setup, pending decisions, insufficient evidence and faults, and take a relevant next action. |
| A10 | Confirmed workspace-wide positioning reset; scoped scoring; manual/rubric distinction; numeric placement and revision-guarded writes. | Axis changes cannot silently reinterpret old placements, late results cannot overwrite current meaning, and failed saves preserve persisted state. |
| A11 | Correctable persona creation fields; archive/restore; separate decision/validation units; actual lens effects and inspectable journey/content-stage crosswalk. | Personas stay maintainable without deleting research or inventing equivalent classifications, sources or relationships. |
| A12 | Independent settings recovery; recipient-specific atomic guide ledger; confirmed-failure retry and unknown-outcome reconciliation; resend announcements. | Unavailable settings do not look like first run, and recovery avoids blind duplicate submissions or false delivery claims. |
| A13 | Local Files scrolling/width constraints; preview keyboard focus round trip/retry; full dated spend table. | Long source material and daily values remain inspectable on narrow screens and without pointer hover. |
| A14 | Human-readable company/action/time workflows; IDs in disclosures; accurate view-specific periods/sample bounds; history filter before limit. | August history no longer masquerades as a recent-period metric; current work cannot starve the history list, and repeated company runs are distinguishable. |

## A14 data contracts

| Surface | Actual coverage |
| --- | --- |
| Spend summary and daily table | Selected UTC `[start, endExclusive)` usage period. Zero days remain included; estimated versus confirmed billing remains distinct. |
| Workflow spend / mean successful event cost | Top 10 positive-cost workflow groups within the selected period. Mean cost uses priced successful usage events, **not completed operations**. |
| Workflow identity | Existing profile/evidence/proposal links plus dossier and operation-backed Signal/event/trend/positioning links identify the company when available. Full UTC record time distinguishes runs; unlinked groups use first usage in period and explicitly disclose no company link. IDs are technical details. No invented company association for missing records. |
| Routing task/attempt metrics | Selected UTC reporting period. |
| Quotas on Routing | Current scope configuration/calibration using its own rolling window, not historical quota state for the reporting period. |
| Current operations | Up to 200 active-company/workspace operations: running, queued, awaiting review, newest first within state. Counts are operations, not candidates. |
| Operation history | Newest 50 non-current or archived-company records by creation time across all dates. Filtering precedes the limit; counts cover only this loaded history. Requested and actual started times are distinct. |
| Open issues | Latest 50 open records for active companies by last-seen time across all dates. Occurrence counts are per issue, not selected-period totals. |
| Policy review | Latest 5,000 recorded decisions across all dates, with loaded count/date bounds and sample coverage retained in the displayed Markdown. Read-only proposals, not automatic policy changes or complete lifetime history. The separate CLI defaults to local data/up to 20,000 decisions and may differ. |

The amounts, pricing/routing rules, daily series and successful-event denominator were not changed by A14. A09 exact review/recovery destinations and archived read-only behavior remain.

## Validation

Final connected verification for A14:

```sh
npx tsx --test tests/dashboard-truth.test.ts tests/cost-lab-clarity.test.ts tests/accessible-inspection.test.ts tests/readiness-recovery.test.ts tests/cost-periods.test.ts tests/dashboard-format.test.ts tests/dataset-files.test.ts tests/dataset-files-review.test.ts tests/dataset-files-import.test.ts tests/scope.test.ts tests/working-context.test.ts tests/regulators-navigation.test.ts tests/regulators-view.test.ts
# Passed: 86/86.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Failed only on six known baseline diagnostics in production-smoke/signals-stage tests; no new diagnostics.
```

The new tests execute actual repository and spend SQL against isolated SQLite, verify company/action/time identity for repeated dossier runs, preserve costs and event denominators, exclude old-period usage, handle orphan references, and prove history still appears behind 60 current operations. Server-rendered tests verify all four dashboard coverage contracts, including sample disclosure in the Markdown report and the distinct CLI coverage. A13 tests retain daily-date/amount and Files access regressions.

Changed-file ESLint and `git diff --check` passed. A balanced-link scan checked **239 relative file links across all 18 changed/new Markdown documents**, with no missing targets (file targets, not a remote-URL or every-fragment audit). Both in-app release-note pages now distinguish current source from historical releases. Their historical disclosures opened/closed by native keyboard at 320px with no console errors or page overflow. The long migration filename wraps rather than widening the email notes.

All four actual local dashboard views showed their correct period/all-date descriptions and date-control visibility at **320/768/1280px**, with body/document widths matching the viewport. The local fixture has no spend usage; populated cost identity/amounts are covered by isolated real-SQL and rendered-component tests, not claimed as a populated browser drill. These checks do not replace production acceptance or a physical screen-reader audit.

Earlier action-specific tests, browser checks and limitations are retained under each action in the [audit](ui-ux-audit-2026-10-26.md#implementation-progress), rather than represented as a new full-suite or production run.

## Migration and rollout boundaries

- D1 prerequisites include `0035_brief_readiness.sql` (A09) and `0036_positioning_revision.sql` (A10), in addition to the pre-existing ordered migration chain.
- Supabase prerequisite: `20261026210000_email_intake_guide_delivery.sql` (A12). **User-reported SQL success**, not independently verified remote application/environment. Coordinate old guide-RPC shutdown and the app rollout; reconcile unknown recipients against Postmark before retry.
- A11, A13 and A14 add no migration or dependency.
- No production mutation, new application deployment, real email send or paid/live AI request was made for A14. Local browser/fixture writes are not remote acceptance.
- Current Access-to-Supabase source behavior requires configured signing/mapping/RLS. Documentation reconciliation does not establish an environment's configuration or approve onboarding a second user.

## Documentation reconciliation inventory

Current product documentation and in-app release copy were checked against this implementation. Historical PRDs, prompts and acceptance/deployment records remain historical, not silently rewritten as shipped behavior.

| Documentation | Disposition |
| --- | --- |
| [README](../README.md) | Reconciled current root/navigation, retired module/email-UI claims, A14 metric coverage and links to this summary/Notion draft. Retains A01-A13 contracts/operator guidance. |
| [Competitive Intelligence](competitive-intelligence.md) | Added current Dataset -> Exploration -> review -> Context flow; distinguished retained details/compatibility routes from primary navigation. |
| [Personas](personas.md) | Corrected entry point, editable fields/lifecycle API, separate work units, source eligibility, lens and two-stage-vocabulary boundaries. Historical September validation remains dated. |
| [Email Intake](email-intake.md) | Promoted current Files/settings/Access-bridge contract; labelled old cookie-session/email UI descriptions historical; corrected implicit-AI title workflow and added A12 delivery/recovery boundaries. |
| [Audit/backlog](ui-ux-audit-2026-10-26.md) | A01-A14 completion, exact evidence, residual limits and migration status. Original finding descriptions remain the audit baseline. |
| [Market dossier release notes](market-dossier-release-notes.md), [Market Signals release notes](market-signals-release-notes.md), [Email Intake release notes](email-intake-release-notes.md) | Added current reconciliation pointers/status; A14 entry distinguishes local implementation from release. Older dates/commit/deployment evidence preserved. |
| In-app [Market Signals notes](../app/(rail)/competitive-intelligence/release-notes/page.tsx), [Email Intake notes](../app/(rail)/email-intake/release-notes/page.tsx) | Current local update and present-day flow; old entries/roadmap explicitly historical rather than current UI claims. |
| [Framework](market-dossier-framework.md), [dossier plan](market-dossier-implementation-plan.md), [Personas plan](personas-operations-plan.md), [positioning plan](positioning-axes-from-signals-plan.md) | Current/superseding-decision pointers. Original design intent remains reference material; aggregate export, separate Regulators navigation and stage-vocabulary unification are not current commitments. |
| [Email pre-implementation snapshot](email-intake-evidence-ux-current-state.md), [identity readiness record](email-intake-identity-bridge-beta-readiness.md) | Historical/superseded notices and current-source pointer; old disabled-bridge/cookie-session directives are not current runtime instructions. No claim that rollout gates were accepted. |
| [Archive pattern](archive-pattern.md), [production render reliability](production-render-reliability.md) | Corrected persona-specific non-destructive archive boundary, Dataset regulator location and visible quota/settings failure behavior. Deployment/smoke contracts retained. |

Other documents were reviewed for audit relevance by purpose/current-contract references and retained, not re-certified or rewritten:

- **Architecture unaffected by A14:** [AI router](ai-reasoning-router.md).
- **Original market design/research/prompts:** [company dossier PRD](company-dossier-prd-prompt.md), [Timeline PRD](context-evolution-timeline-prd-prompt.md), [onboarding PRD](onboarding-own-company-first-prd-prompt.md), [Signals PRD](signals-stage-and-confidence-prd-prompt.md), [governance research](competitive-intelligence-industry-governance-research.md), [regulators redesign](regulators-redesign-prompt.md), [restructuring prompt](restructuring-app-prompt.md), [CI build prompt](competitive-intelligence-build-prompt.md), [improvement plan](competitive-intelligence-improvement-plan.md), [improvement prompt](competitive-intelligence-improvement-implementation-prompt.md), [AI Cost Lab fix prompt](ai-cost-lab-operational-fix-prompt.md).
- **Original email implementation inputs/roadmaps:** [Evidence UX plan](email-intake-evidence-ux-implementation-plan.md), [Evidence UX prompt](email-intake-evidence-ux-implementation-prompt.md), [handoff prompt](email-intake-next-steps-codex-handoff-prompt.md), [onboarding/lifecycle prompt](email-intake-onboarding-and-lifecycle-prompt.md), [personalized-address prompt](email-intake-personalized-capture-address-prompt.md), [Phase 3 prompt](email-intake-phase-3-structured-parsing-prompt.md), [Phase 4 prompt](email-intake-phase-4-safe-previews-prompt.md), [review-intelligence prompt](email-intake-review-intelligence-prompt.md).
- **Historical records:** [4 August deployment report](postmark-inbound-deployment-report-2026-08-04.md), [earlier product update](p2000-os-was-updated-bright-otter.md). Their original deployment/test claims were not re-executed or upgraded to current acceptance.
- **External Notion:** paste-ready content prepared; live contents/publication **not verified**.

## Remaining product boundaries

Search is explicit/paid-provider bounded, not an exhaustive crawler; reading is a disclosed selection, not the whole corpus. Title assistance is not general automatic text cleanup. Dates without source support cannot become accepted events. Persona crosswalks are related filters, not equivalence or automatic relationships. Positioning uses confirmed reset, not axis-pair history. Unknown email submissions require reconciliation; no delivered-webhook/idempotency guarantee is invented. Legacy detail styling and original follow-on product roadmaps are not made complete by this audit.
