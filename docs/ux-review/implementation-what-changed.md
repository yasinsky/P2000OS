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

## Not done

- Duplicate mentions of one report are not yet grouped into one change (events already supersede or dedupe on extraction; no further grouping was added).
- "Since last viewed" is not built (needs a read-state decision).
- Insights (ranked, generated) are not listed here, only events; the dossier still mixes both.
- A dossier that includes uncited events or a toggle to include them was deliberately not added; the dossier still cites stored evidence only.
- A cross-company summary line is present; there is no combined cross-company feed or sorting beyond "most changes first".
- Keyboard and screen-reader checks, narrow layouts, and the original company's real data.
- UX-06 (cited copy artifact) builds on this view and is not started.
