# User Experience research and validation

This plan distinguishes recorded behavior, inspected implementation, general UX guidance and untested product choices. External guidance supports the design approach; it does not prove that a particular PMM OS layout will work.

## Evidence baseline

Baseline commit: `cc641a5`, 3 December 2026. Three session notes and their timestamped findings underpin [graph.yaml](graph.yaml). All three sessions belong to S1; other graph scenarios have no observed steps. The dossier frame at [16:13 in part 3](sessions/2026-12-03-S1-competitor-move-3/frames/at-1613.jpg) visually corroborates long, full-width rows of text and small inline citations. Live behavior has not been re-tested during this initiative kickoff.

The following code checks are the historical kickoff diagnosis at `cc641a5`, not the current implementation state. Navigation and candidate recovery have since changed; consult the [current handoff](handoff.md) and delivery records before treating a row as an open defect.

| Inspected implementation | What it establishes | What still needs validation |
| --- | --- | --- |
| `rail-shell.tsx` | Section detection takes pathname; company detail matches Dataset | Query-aware dossier ownership and every return path |
| `working-context.ts` | Local return URL validation, scope preservation and labels already exist | Whether all relevant links use them and restore selection |
| `chat-timeline-candidates.tsx` | Busy/error/result and partial retry UI already exist; Irrelevant is a rejection-reason default | Discoverability, state after reload and end-to-end entry flow |
| `dossier-composition.ts` | Change section consumes time-windowed events and recent insights | Why the recorded company's section fails readiness or lacks qualifying data |
| `ask-session.ts` | Bounded tab-local conversation snapshots keyed by workspace and scope | Desired durable history and parity across channels |
| `54868f4` on main | Held-source capture action has a subsequent fix | Populated browser verification and other failure modes |

## Targeted external research

Reviewed 3 December 2026. Primary sources only. Tavily was attempted but its configured credential was rejected; the sources below were retrieved through web browsing.

| Source | Supported guidance | Application and limit |
| --- | --- | --- |
| [Nielsen Norman Group usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) | Communicate system state, use recognizable concepts, support control and recovery, and reduce irrelevant information | Supports T3/T4/T5; does not determine our section names, default date range or number of visible actions |
| [Microsoft HAX support efficient correction](https://www.microsoft.com/en-us/haxtoolkit/guideline/support-efficient-correction/) | Make partly wrong AI output editable and recoverable | Supports T6 correction controls; correction persistence and downstream behavior require product-specific design |
| [W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) | Make relevant status changes programmatically available without requiring focus | Announce operation results and counts; do not rely solely on temporary visual toasts or move focus on every update |
| [W3C minimum target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | Target size is at least 24 × 24 CSS pixels or satisfies applicable spacing/other exceptions | Replacing many buttons with a pencil must retain a usable target; this is not a recommendation to make every target exactly 24 pixels |

Project application: show useful content first, expose deeper evidence and diagnostics on demand, and keep frequent task controls discoverable. These are proposed choices supported by the recorded friction and general guidance, to validate with prototypes.

## Open decisions and how to resolve them

| Decision | Working direction | Research or evidence needed | Gate |
| --- | --- | --- | --- |
| Meaning of new | Explicit date range initially; distinguish event date and discovery time | Inspect late arrivals, corrections and source dates; test comprehension with PMMs | UX-05 |
| Since last viewed | Optional, per-user behavior only after a read-state specification | Decide cross-device persistence, unread reset and unseen changes within a viewed list | Before read tracking |
| Why dossier changes are empty | Diagnose gates before lowering thresholds | Trace a known accepted recent event from storage through input query and section readiness | UX-05 |
| What counts as evidence for Ask | Authorized eligible records with transparent coverage | Trace current quality, review, archive and identity filters; compare recall on fixed questions | UX-08 |
| Free-text scope ambiguity | Display interpretation and ask when needed | Test similar company names, relative dates, “us,” cross-company and regulatory queries | UX-08 |
| Navigation ownership | Context owns interpretation; Dataset owns input management | Test dossier/profile transitions, deep links and whether labels match users' expectations | UX-01 prototype, UX-20 broader validation |
| Thinking-point disposition | Explicit handled/history/reopen behavior | Decide personal versus workspace state and what should resurface after new evidence | UX-07 persistence |
| Corrections and annotation | Preserve raw evidence; revise derived knowledge with history | Trace extraction → storage → indexes → summaries; define invalidation and conflict resolution | UX-10/12 |
| Regulation summary surface | Small source-linked explanation near the insight | Test whether a panel suffices; verify current authoritative documents for actual claims | UX-16 |
| Noise ranking | Reversible deprioritization, not silent removal | Ask PMMs when stock/financial news matters and evaluate false exclusions | UX-15 |
| Slack parity | Same answer contract; thread-local scope | Read current official Slack integration docs at implementation time; test linked-user permissions, retries and limits | UX-19 |
| Broader product coverage | Existing S2–S5 scripts | Observe weekly scan, battlecard, persona and first-run tasks; recruit additional PMMs | Wider release claim |

Do not block well-evidenced error feedback or orientation fixes on open research about the entire information architecture. Do not mark the decisions above resolved by a general design article.

## Evaluation fixtures

Prepare deterministic populated fixtures with known expected outcomes before implementation validation:

1. A competitor with one accepted dated change, duplicate mentions, older evidence and a supported implication.
2. No changes in range, versus no sources, stale sources, a failed scan and unavailable retrieval.
3. Timeline extraction with accepted/rejected/pending candidates, a date missing its year, duplicates and a partial failure.
4. An AI-filed unreviewed event distinct from a human-confirmed event.
5. A wrong geography from page language, a removable label and a correction surviving reprocessing.
6. A dossier with insufficient inputs, then enough eligible inputs, including repeated claims from one report.
7. An Ask answer with relevant evidence outside an initial sample, conflicting evidence, ambiguous scope and no supporting evidence.
8. A blocked source, unsupported preview, error page, discovered PDF and a failed request.
9. A completed/deferred thinking point, new supporting evidence and a reopen action.
10. Two workspaces and linked/unlinked/revoked Slack users for isolation and channel parity.

## Task walkthrough

Give the PMM the S1 job without teaching routes: “A competitor shipped something. What changed and does it matter to us? Produce a short summary you could paste to Slack.” Use the same fixture for before/after comparison. Let the participant explore; record help separately rather than silently counting assisted completion.

Observe discovery of the change, interpretation of scope/dates, evidence inspection, return navigation, a candidate acceptance, refresh/revisit, manual correction and summary copy. Ask the person to explain what happened after each key action. Repeat with no-result and partial-failure fixtures. Add S2–S5 before claiming coverage beyond the competitor-move journey.

| Measure | Record | Initial gate |
| --- | --- | --- |
| Task completion | Correct summary produced with usable citations; assisted/unassisted | All scripted release runs complete; report participant count |
| Time to useful result | From task start to usable cited paragraph | Establish baseline first; set target after comparable runs |
| Navigation | Unplanned section hops, lost-context incidents, recovery | No critical dead end or lost selection in tested paths |
| Outcome comprehension | Participant identifies saved state and exact destination | Correct after acceptance, failure and refresh |
| Trust | Supported claims, contradictions, correction persistence | No unsupported factual assertion in release fixtures; no silently lost correction |
| Retrieval | Relevant records retrieved against a known eligible set; citation support | Agree evaluation threshold after baseline; never imply all evidence was searched if it was not |
| Preservation | T7 useful behavior still available and understandable | All six positive patterns pass the comparison walk |

Prototype targets such as fewer steps or faster completion are hypotheses until measured. A small qualitative sample diagnoses friction; it is not a statistically representative success estimate.

## Accessibility and resilience checks

Check keyboard order, visible focus, menu labels, tab semantics, dialog focus return and status announcements. Exercise narrow layouts, desktop, zoom, long names, long translated text, empty and large lists, and high-density matrices. Keep touch targets usable; ensure sticky headings do not cover controls. Pair automated checks with keyboard and screen-reader inspection; these checks alone do not establish full WCAG conformance.

Exercise slow requests, offline/error responses, retry, duplicate submission, partial success, refresh during work, expired authorization and unavailable storage. Check pagination and filters together: counts, selection and back navigation must describe the same dataset. Do not conceal failed or held work under a tidy empty state.

## Verification and release record

For each implementation slice, attach the relevant session link, before/after browser evidence, fixture, exact command/results and remaining limitations. Use focused tests for state transitions, scope, return URLs, evidence eligibility and persistence. Follow repository CI requirements for application changes; full-suite requirements remain in force. Browser walkthroughs are mandatory for claims about task clarity. Documentation-only kickoff validation checks links, anchors, graph integrity and diff hygiene; application tests are not evidence of usability.

Keep the observed graph unchanged until a new observation supports it. Record later sessions with timestamps, update the graph, and rerender with `node scripts/ux-review.mjs graph`. When code changes ship, update product documentation to match implemented behavior and record any remaining gap rather than marking the entire theme complete.
