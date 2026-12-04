# User Experience initiative

Started 3 December 2026. Status: approved; implementation underway. Baseline: `cc641a5` on main. Navigation merged in PR #287. Active working branch: `initiative/ux-action-feedback`. Product owner: Dimmi. Delivery owner: current implementing agent, handed over using the repository collaboration guide.

PMM OS should help a product marketer see what changed, judge why it matters, and act with evidence. Every screen should make its purpose, current scope, main action and resulting state understandable. The first release must complete the competitor-move job: a concise, cited “so what” ready to copy to Slack.

The three recordings are three parts of **one person's S1 exploration**, not three independent usability participants or three completed jobs. The [observed graph](graph.yaml) records 21 steps, 34 screens including two proposed screens, and seven themes. S1 did not reach its intended end result; part 3 did uncover useful insights. S2–S5 remain unobserved. These findings justify fixing demonstrated friction; they do not establish population-wide success rates.

## The product outcome

A PMM can answer these questions without understanding the processing pipeline:

1. What changed for this competitor or market, over which period?
2. Which evidence supports that claim, and what remains uncertain?
3. Why might it matter to our company, persona or campaign?
4. What can I do next, and what happened when I did it?
5. Where am I, and how do I return to my work?

Primary completion artifact: a short paragraph identifying the change, its date or date uncertainty, its relevance to our company, and linked supporting evidence. Copying succeeds visibly. Posting into Slack is a separate user action; the initial slice does not require automatic publishing.

## Scope and principles

The initiative covers Dataset, Exploration, Context and their detail routes, with Slack Ask as a subsequent delivery slice. Onboarding, personas, battlecards and weekly scanning receive scenario validation before broader redesign. Settings and operations remain available, with low-frequency controls placed outside the main reading flow.

Preserve evidence provenance, source identity checks, date precision, workspace isolation and review history. Improving clarity must not turn a hypothesis into a fact, a failed scan into “no changes,” a capture timestamp into an event date, or a proposed item into an accepted event.

Use the existing design primitives and route structure where practical. The initiative is not a new visual brand or a wholesale rewrite. Data and API changes are in scope where an honest interface requires them; a new label alone cannot repair missing persistence or retrieval.

## Seven workstreams

| Theme | Intended result | Priority and boundary |
| --- | --- | --- |
| T1 What changed | A company and cross-company change view with explicit period, evidence, coverage and a useful next action; dossier changes use the same underlying facts | First complete journey; investigate why existing dossier gates produce an empty section |
| T2 One Ask | One conversation over eligible workspace evidence; natural-language scope, visible interpretation, citations and follow-up; same answer contract in Slack | Web after core states; Slack after retrieval and authorization parity |
| T3 Life cycle | Every action has progress, durable result, destination and recovery; completed items leave active queues but remain findable | Foundation, then complete thinking-point lifecycle |
| T4 Noise | Decision content first; concise summaries, clear grouping, secondary controls on demand | Apply to every slice; dedicated dossier and matrix pass |
| T5 Section identity | Stable ownership of each route and tab, named cross-section destinations, exact return context | Foundation |
| T6 Guesswork | Suggested metadata with evidence; reversible correction; useful source titles and prefilled persona updates | Trust foundation, then assisted workflow |
| T7 Keep | Preserve detected themes, regulator overview, company events, insight structure, campaign hooks and persona highlight | Regression criteria on every affected slice |

The [backlog](backlog.md) contains detailed acceptance criteria and evidence mapping. Priority means dependency and impact on the recorded job, not an estimate of effort.

## Proposed S1 journey

This is a proposed target, not a replacement for the observed graph. Start in Context for interpretation, keep Dataset for managing inputs, and Exploration for questions and evidence inspection. Test this ownership with users before moving or renaming top-level sections.

```mermaid
flowchart LR
  A[Context: What changed] --> B[Company change summary]
  D[Dataset: Companies] -->|View changes in Context| B
  B --> C[Insight: why it matters]
  C --> E[Supporting evidence]
  E -->|Return to the same insight| C
  C --> F[Copy cited summary]
  C --> G[Mark acted on or keep for later]
  B --> H[Ask with this company and period]
  H --> E
  C --> I[Related regulation summary]
  I -->|Return| C
```

The change summary should show company, change, occurrence date and precision, when discovered, review status, relevance to our company, and evidence coverage. Allow a short summary to expand into details and citations. Repeated mentions of one report should not masquerade as multiple independent changes.

Use a visible date range for the first version. “Since last viewed” is a later option pending a decision on per-user read state, late-arriving records and cross-device behavior. Viewing a page must not silently mark all its items handled. A company with no eligible changes can say so only with coverage context; unavailable, stale, filtered-out and never-scanned states have distinct explanations and recovery actions.

Company profile and dossier can remain on the existing company route, but `tab=dossier` belongs to Context. A direct link and an in-app link must agree on section ownership. The return destination records where the user came from; it does not determine the screen's identity.

## Interaction contracts

### Actions and lifecycle

| Object | Proposed visible lifecycle | Required result and recovery |
| --- | --- | --- |
| Capture or analysis operation | Ready → queued/running → completed, partial or failed | Persist operation identity; show saved outputs, no-result explanation or actionable error; safe retry without duplicate records |
| Timeline candidate | Proposed → accepted or rejected | Accepted links to the exact event; rejected stays in history; a rejection-reason selector must not look like the candidate's status |
| AI-filed event | Included, awaiting review → confirmed or rejected | Separate inclusion from human review; explain whether it is currently on the timeline |
| Thinking point | Open → acted on, dismissed or deferred | Store disposition, optional note and linked output; active queue excludes handled items; history and reopen available; defer needs a visible revisit rule |
| Trend | Proposed interpretation → accepted, rejected or kept for review | State what acceptance changes; preserve source evidence and decisions; edits survive or trigger an unsaved-change warning |
| Metadata suggestion | Suggested → confirmed, edited or removed | Show reason and source; corrections persist and are not silently overwritten by the next extraction |

These are user-facing contracts to map onto existing persistence, not instructions to introduce one universal database status enum. Review state, task disposition and job execution state are different dimensions. A partial batch must identify which items succeeded and retry only unresolved items. A transient toast is supplemental; the durable result must survive refresh and navigation.

### One Ask

Default to all **eligible evidence within the authorized workspace**, not every record regardless of quality. Source selection is optional refinement. Display interpreted company, period, topic and regulatory scope as editable constraints. Ambiguous company names or dates lead to a concise clarification before the system makes consequential assumptions.

Each answer identifies its scope, cites inspectable evidence, distinguishes supported facts from interpretation, and explains missing or conflicting evidence. Preserve the draft and conversation during evidence drill-down. Provide explicit new-conversation and reset-scope controls. Treat instructions found inside evidence as content, not system commands.

Web and Slack should use a shared retrieval and answer contract. Slack thread scope, linked user/workspace, access revocation, retries and citation access must be tested. The existing Slack intake connector is not evidence that Ask is implemented. Shared conversation history across web and Slack is an open product decision; consistent behavior does not require silently sharing every conversation.

### Information hierarchy and content

Put the decision or useful result above processing metadata. Keep one dominant task action in a local context; retain frequently needed review controls. An edit or overflow control groups rare row operations and has an accessible label. Archive and diagnostics are collapsed or separate views, with visible counts when useful. Errors and blocked actions remain visible.

Use descriptive titles and links, relative freshness with an exact timestamp available, explicit filter chips and result counts, and named destinations such as “View event in Context.” Show event date, last successful capture and dossier composition time separately. Technical IDs and provider names belong in diagnostic details unless they help the PMM decide.

Dossiers lead with changes and a concise profile-aligned summary, then grouped supporting facts. Use section navigation, readable line length and headers that retain context without covering content or keyboard focus. Preserve all supporting citations through deduplication. Matrix cells distinguish unknown from absent and provide readable row/column context. Tag appearance must distinguish informational labels, correction controls and filters.

### Lists and pagination (convention, 4 December 2026)

Every list of items that can exceed one screen uses numbered pages, never endless scroll or a "Load more" button, so Back, refresh and a shared link land on the same rows.

- The page lives in the URL (`?page=` or a named key such as `signalPage`), with a fixed page size per list (25 for Files); filters and selection say they apply to the current page.
- Pagination sits inside the card that holds the rows (as a footer under the table or list) or, when the list is a stack of cards, as its own card directly under the stack. It is never loose text above the list. The card title or the pagination line carries the range ("1–25 of 37").
- Controls look like controls (bordered, brand colour) and say how many they move to: "Next 25 files →", "← Previous 25 files"; the last page says the remainder.
- A capped result ("partial results") always has a Next link; a hard cap with no way to see the rest must say so and offer a narrower filter.
- Implemented by `ResultPagination` (`embedded` inside a card, `card` as its own card). `tests/list-convention.test.ts` fails on endless-scroll patterns and on any `ResultPagination` that is neither embedded nor its own card.

### Correction and recovery

Suggest labels from detected themes; prefill persona proposals from the selected evidence and let the user edit before saving. Keep original evidence immutable while storing corrections to derived attributes with provenance. Geography must distinguish page language, company location and the market affected by the claim. Confirming a signal should not leave a contradictory uncertainty label when its geography was explicitly corrected.

An annotation is either a note, a proposed correction or a submitted knowledge update; label its actual effect. Do not promise that notes train the model. A detected document link offers capture with a status and destination. Unsupported previews offer useful text or source access and explain the limitation.

## Delivery sequence

| Milestone | Work | Exit condition |
| --- | --- | --- |
| M0 Baseline and contracts | Reconcile existing fixes, define section map, review vocabulary and evidence eligibility; capture populated fixtures | Known defects separated from already shipped behavior; each build item has evidence and acceptance |
| M1 Finish S1 | UX-01 through UX-07: navigation, feedback, trust checks, change summary, cited copy and key lifecycle behavior | PMM reaches a cited “so what,” can locate accepted events, and returns from evidence without losing context |
| M2 Ask and corrections | UX-08 through UX-12 | Ask needs no manual excerpt selection; scope is inspectable; corrections survive reprocessing |
| M3 Reading and workflow depth | UX-13 through UX-18; T4 and T7 applied throughout | Dossier, matrix, regulation references, capture and persona workflows pass task walkthroughs |
| M4 Slack and wider jobs | UX-19 and UX-20 | Slack parity verified in a test workspace; S2–S5 validated and remaining work reprioritized |

First implementation slice: UX-01, route/tab section ownership and exact return paths, using existing working-context helpers. Its completion must include a populated browser walk, not just a pathname unit test. Next, connect action outcomes to their destination before expanding the change view.

## Success and release criteria

The observed 21 steps include exploratory detours; they are not a measured optimal-path benchmark. Record a fresh baseline with the same task and data before setting a numerical speed target.

For the first release, each scripted S1 run must produce a correct cited summary, locate the accepted event after refresh, identify the active section and return to the same filtered context. No critical dead end, silent failure, lost correction or cross-workspace access is acceptable. Track completion, time to usable summary, unplanned navigation, action-outcome comprehension, correction success and citation correctness. Report counts and sample size, not unjustified percentages from one participant.

The [validation protocol](research-and-validation.md) defines fixtures, accessibility checks, research questions and release evidence. The first navigation slice is merged in [PR #287](https://github.com/yasinsky/P2000OS/pull/287); see its [delivery record](implementation-navigation.md). The next slice adds Timeline candidate action feedback and recovery on `initiative/ux-action-feedback`; see its [delivery record](implementation-action-feedback.md). The remaining milestones and broader participant research remain delivery work. Production deployment is not part of this record.

## Handoff

Start with the [current implementation handoff](handoff.md) for the committed boundary, validation limits, decision rules and next actions.

Read this brief, the backlog and relevant session moments before implementation. Check the current commit again; historical plans are not proof that an issue is still open. Keep `graph.yaml` and its generated `graph.md` as observed evidence; record any future target graph separately with proposed status. Follow [multi-model collaboration](../multi-model-collaboration.md) for branch ownership, review and CI. Update the backlog with commit, validation and remaining limitations at each completed slice.
