# What changed (UX-05 first slice)

4 December 2026. Branch `claude/ux-review-handoff-context-5ed5e8`, [PR #289](https://github.com/yasinsky/P2000OS/pull/289). Status: first UX-05 slice, not deployed. UX-05 is not closed.

## Diagnosis: why the dossier's "What is changing now" can be thin

Traced `dossier-composition.ts` (`what_is_changing`, 90-day window by event date) and `dossier-repository.ts` (`loadEvents`). The section is built from accepted, non-superseded events **that cite stored evidence**, plus recent ranked insights. In the populated fixture, an accepted manual event ("Northwind releases Reporting 2.0", 15 Oct 2026, no citation) is on the Timeline but absent from the dossier, with no explanation. So the dossier and the Timeline silently disagree. Window, readiness and date handling behave as written. The original recorded company's data was not available, so this is the cause found in the fixture, not proof it was the only cause for that company. No threshold was lowered.

## What shipped

- **Context › Changes** (`/context?tab=changes`): per organisation, the accepted events whose event date falls in an explicit period. Period is a preset (30, 90, 180, 365 days; default 90, matching the dossier window) or an explicit From/To range; invalid or reversed input falls back to the default rather than guessing.
- Each change shows what happened, when it happened and the date precision, **when it was recorded** (kept apart), the single review state with whether it is on the Timeline (`reviewStatus`, UX-03), cited excerpts with source links, and "View event on Timeline" (with an in-app way back to Changes).
- A change with no stored evidence says so: on the Timeline, but a dossier cannot rely on it.
- **Empty is explained, by kind** (`summariseCoverage`): no monitored source, held pending identity confirmation, never captured, every source failing, stale, or current. "No changes in this period" is only stated as quiet when coverage is current; otherwise the card says it cannot be read as quiet and links to Sources. Proposed events in the period and earlier accepted events are counted and linked, never counted as changes.
- Links in: Dataset › Companies "View changes in Context" per competitor; the dossier's What is changing section links to Changes for that company.
- Pure logic in `lib/competitive-intelligence/changes.ts`; no AI, no scoring, no writes, no migration.

## Verification

- `tests/changes.test.ts` (5): period resolution, five coverage states plus held, event filtering/order/dates, uncited and AI-filed rows, quiet versus coverage gap, scheduled events. `tests/working-context.test.ts`: the Changes return label. `tests/d1-reads.test.ts` caught and fixed a link without `prefetch={false}`.
- Browser, local D1 fixture: Northwind (2 accepted changes, one uncited and flagged; 1 proposed in period), Acme (no source), Tangelo (held source) and Northwind under a 30-day period (failing coverage, 3 earlier events) each showed the right explanation; View event on Timeline opened the event and Back returned to Changes with its period; both new links render.

## UX-06 first slice: cited summary to paste into Slack

On each Changes card that has changes, "Draft a cited summary to paste into Slack" opens a panel. The PMM selects which accepted changes to include (up to five cited ones are preselected, so it stays short), writes **why it matters to us** in their own words, and copies a plain-text summary: company and period, one bullet per change with its date (month-only and scheduled dates are said as such), the original source URL and the PMM OS evidence link, then the interpretation labelled "author's interpretation, not evidence", then notes.

Rules enforced in `lib/competitive-intelligence/change-summary.ts` and tested in `tests/change-summary.test.ts`: only changes that cite stored evidence are stated as fact (uncited ones are disabled and disclosed in a note); a missing interpretation is a warning, never generated text; AI-filed, unreviewed changes are marked; "Showing N of M" and coverage problems (failing, stale, never captured, no source) are noted in the paste. No AI runs and nothing is posted. Copy reports success ("Copied N changes with source links. Nothing was posted.") or failure ("Copy was blocked by the browser. Select the text in the box…"). The selection and interpretation are kept in the tab, so following a source link and returning ("← Back to Context · Changes") reopens the same draft.

Verified in the browser: preview content, copy success and blocked-copy messages, and the evidence round trip. Not done: AI-assisted drafting of the interpretation, editing the generated text directly, cross-company summaries, a stored history of summaries, and keyboard/narrow-layout checks. UX-06 is not closed.

## UX-05 gaps closed (4 December 2026, second pass)

- **Repeated mentions fold into one change.** Accepted events of the same type, exact days within a few days of each other, and either the same claim (identical significant words) or the same quote from the same evidence become one change; similar wording alone, month-only dates, other types and events a month apart never merge: "Reported 2 times; merged into one change with all 2 sources kept", with the other wording shown. Different occurrences, other types, or events a month apart are never merged. The lead is the reviewed member; a merge is only called unreviewed if every mention was AI-filed.
- **Implication with uncertainty.** Each change shows "Why it may matter" only from what extraction recorded (rationale or context), labelled "recorded at extraction, not verified" with a High/Medium/Low confidence word, or says none was recorded. Ranked insights generated in the period appear per organisation with their first implication, confidence and how many assumptions they rest on.
- **Dossier and Changes agree.** The dossier's What is changing now now says how many accepted events in its window it left out for citing no stored evidence, names them, and points to Context › Changes; Changes lists the same events with the same reason and the ranked insights the dossier draws on. The dossier still states only cited facts.
- Checked at 375 px: no horizontal overflow; standalone links and checkboxes were enlarged toward the 24 px target. Keyboard and screen-reader passes are still not done.

Tests: `tests/changes.test.ts` (8) for grouping, implication and insights; `tests/company-dossier.test.ts` (24) for the disclosure note. Browser: the merged row, the implication and the dossier note after recompose.

## Since last viewed (per person, decided 4 December 2026)

Product-owner decision: per person. Migration `0073_change_seen.sql` adds `ci_change_seen (user_key, company_id, seen_through, updated_at)`; `user_key` is the signed-in email in lower case (workspace email, `local` in development), so two admins who share the original database keep separate states, and state is server-side so it follows the person across devices. **Apply 0073 to the admin database and every member database before deploying.**

- **Meaning of new:** an accepted change was *recorded* (not dated) after the person's marker for that organisation. A merged change is new only if its earliest mention is. A late arrival dated before the period is counted and linked ("N more recorded since are dated outside it", Widen to 365 days), never hidden by the date range.
- **Viewing never marks.** The marker moves only with Mark as seen (per organisation) or Mark all as seen, and only up to the moment the page was rendered (`through` = render time, clamped to now), so a change recorded while the page was open stays new. A marker only moves forward, so a stale tab cannot undo a newer one.
- **Not tracking yet** is a distinct state: nothing is labelled new until the person starts tracking. "Show only new" with nothing new says "Nothing new since …" and how many changes are already seen, which is different from "No changes".
- `POST /api/v1/competitive-intelligence/changes/seen` (`{ companyIds, through }`); logic in `lib/competitive-intelligence/change-seen.ts` and `changes.ts`.

Tests: `tests/change-seen.test.ts` (per-person isolation, per-organisation, forward-only, clamped to now, migration wiring) and the since-last-viewed case in `tests/changes.test.ts`. Browser, local D1: untracked page shows no New labels; with a marker and two later records, one in-period change is labelled New and the out-of-period late arrival is counted with a widen link; Mark as seen clears it; Show only new then says nothing is new. Not done: per-person state for the other lists that might want it, and a way to stop tracking.

## Not done

- Superseded: duplicate mentions of one report are not yet grouped into one change (events already supersede or dedupe on extraction; no further grouping was added).
- "Since last viewed" is not built (needs a read-state decision).
- A dossier that includes uncited events was deliberately not added; the dossier still cites stored evidence only, and now discloses what it left out.
- A cross-company summary line is present; there is no combined cross-company feed or sorting beyond "most changes first".
- Keyboard and screen-reader checks, narrow layouts, and the original company's real data.
- UX-06 (cited copy artifact) builds on this view and is not started.
