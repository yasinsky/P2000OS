# Post-deploy UI/UX review and screen goals (2026-10-27)

Scope: production `https://app.pmm.zone` after deploy run 40476390684 (commit `72c9465`, workflow success, including the smoke step). Read-only: page text, screenshots and console only. No scans, imports, reviews, AI requests or saves. **Not covered:** mobile widths (the browser would not apply a 390px viewport), keyboard/screen-reader testing, clicking the "2 to review" chip, and every mutating flow. Compared with [the 26 Oct audit](ui-ux-audit-2026-10-26.md).

## Result against the audit

No console errors on any inspected screen, and no layout breakage on desktop. The audit's observable fixes are present in production: Regulators is a Dataset tab, "Reset to all" scope bar, regulatory-context control labelled independent of company selection, bounded-reading disclosure ("120 of 494"), captured-email inventory with counts, plan/period labels on Dashboards, workflow costs with company/action/time, and separated persona decision/validation counts. Mutating fixes (A05, A07, A10, A12 recovery paths) were verified by tests only, not re-driven in production.

## Remaining or new issues

| # | Priority | Screen | Issue | Evidence |
| --- | --- | --- | --- | --- |
| N1 | P1 | Dataset, Context (top of page) | **UX-21 is not resolved.** The "Set up your market view · 4 of 5" banner stays on Dataset and Context, with a primary "Continue setup" button, until an event is accepted. The fifth check, "Timeline has at least one event", can only pass after reading Statements and reviewing a dated candidate, which is outside setup. The banner pushes the page title down on every Dataset tab. | Production; `lib/competitive-intelligence/onboarding.ts:392`, `components/rail/onboarding/checklist-card.tsx` |
| N2 | P1 | Context → Overview | **Dead-end empty state.** "No thinking points yet. Insights appear as evidence is analysed" and "Insights: 0-0 of 0", while 18 files, 494 Statements, accepted Signals and a populated matrix exist. No action is offered to produce insights, and the cause is not stated. The page's headline output is empty with no next step. | Production |
| N3 | P2 | Settings → Budgets & quotas | **Instruction without a control.** "Create an active budget record before budget warnings are shown", but the same page says values are "read-only here for now". Monthly budget and FX rate show "Not configured". A user cannot follow the instruction. | Production |
| N4 | P2 | Context → Overview | **Stage coverage is mostly "No stage".** Of 40 evidence items, 38 have no stage (Tangelo 13/13, Workiva 14/14, Lucanet 4/4). The card shows a mostly empty grid without saying that classification has not run or how to run it. Likely a data/processing state, but it is presented as a result. | Production |
| N5 | P2 | Context → Overview | **Positioning "Suggest positions" is blocked and unconnected.** "0 of 3 accepted signals needed" for 5 companies, with no link to the Signals/review queue that would unblock it. | Production |
| N6 | P2 | Header | **Three attention counters with different meanings:** "2 to review" (header), "4 open issues" (Dataset), "Needs attention · 0" (Files). Issue Center filters show 3 malfunctions and 1 awaiting review. A user cannot tell which to act on first. The "2 to review" target was not tested. | Production |
| N7 | P2 | Exploration → Statements | **Default reading covers about a quarter of the data** (120 of 494; Workiva 60/137). It is disclosed, but the default is the first thing a new user sends, with no one-step way to narrow to a company or topic that fits the limit. | Production |
| N8 | P3 | Dataset → Companies | Button says "Dismiss" while the copy says "Archiving"; the same action has two names. | Production |
| N9 | P3 | Dataset / Exploration / Context | The same three-line "Regulatory market context · Included" panel is shown at the top of every tab, in the first screenful, even when the user is not using regulatory data. | Production |
| N10 | P3 | Settings, Dashboards | Dashboards shows both "Estimated spend $0.32 (248 events)" and "Spend on successful events $0.24 (88 priced events)" next to "Confirmed $0.00", with no one-line statement of which number is the bill. | Production |
| N11 | P3 | Data | Test/typo data in a live workspace: "Acme Test Co" in the Sources organisation filter, "European comission" regulator name, a "[PMM OS verification] Pricing tier test email" file. Not logic defects. | Production |
| N12 | P3 | Product naming | Header still reads "Market dossier · <screen>" although the aggregate market dossier feature was removed. | Production |

Fixed and verified today: the production deploy itself (migrations 0035/0036, smoke markers renamed by A05/A11; PR #93).

## Goal per screen and the features that serve it

Time-to-value is the time from first login to the first decision the user can defend with cited evidence.

| Screen | User goal | Features that enable it today | Gap to close (see issue) |
| --- | --- | --- | --- |
| Dataset → Files | Get my own and competitor material into the workspace and know it is usable. | Drop/upload; captured-email inventory with counts; review before sharing; text-ready status; labels; preview; archive. | Banner above it (N1). |
| Dataset → Companies | Define who I track and who I am. | Add company, Mark as you, active/limit counter, archive. | Naming (N8). |
| Dataset → Sources | Know what is collected and what is not. | Source register, kind/class/org filters, coverage. | None observed beyond cadence wording (audit D4). |
| Dataset → Personas | Maintain buyer profiles and see what they change. | Library, manage/create, source library, journey, lens description; separate pending decisions and validation counts. | None observed. |
| Dataset → Regulators | Manage regulatory sources once and triage updates. | Add regulator, upload update, scan state, filter/status/impact triage, "independent of company selection". | Scan is Off for all three; the page does not say what turning it on changes. |
| Exploration → Statements | Ask a cited question about my market. | Source picker, persona lens, reading task types, disclosed coverage, gap search, timeline candidates. | Default coverage (N7). |
| Exploration → Evidence | Inspect the original captured material. | Per-version records, provenance, processing state. | Not re-inspected today. |
| Exploration → Signals | Find accepted claims by company/claim type/stage. | Nine filters, occurrence counts, regulatory context. | None observed. |
| Context → Overview | See how competitors compare and where to act. | Thinking points, positioning map, matrix, stage coverage, hooks. | Empty headline output (N2, N4, N5). |
| Context → Timeline | Understand how organisations evolved and what is coming. | Range, accepted/proposed, layers, types, market lane. | Empty until candidates are accepted; the link to Statements exists. |
| Context → Dossiers | Use a current cited briefing. | Latest company dossier, stakeholder briefings. | Not re-inspected today. |
| Dashboards | Know what AI cost and what failed. | Period selector, spend table, routing, operations, policy review. | Which number is the bill (N10). |
| Issue Center | Resolve a failed operation safely. | Filters, preserved/not-complete panels, retry safety text, recovery actions. | Counter alignment (N6). |
| Settings | Configure capture, budgets and models. | Alias/sender setup, quotas with edit, models. | Budget control (N3). |

## Recommended order to cut time-to-value

1. **N1:** make the banner dismissible and stop counting an accepted Timeline event as setup completion; show it only on first-run and on Dataset's Files tab.
2. **N2/N4/N5:** replace each empty output with the one action that fills it and its current prerequisite count (for example "0 of 3 accepted signals - open the Signals review queue").
3. **N6:** one attention count in the header with a destination page that groups Review, Issues and Files by what the user can do now.
4. **N7:** offer "narrow to the 120 best-matching Statements for this company" before the first question.
5. **N3:** either add the budget form or reword the message.
6. N8-N12 are copy and data tidying.
