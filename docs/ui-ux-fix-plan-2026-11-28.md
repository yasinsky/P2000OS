# UI audit fix plan, 28 November 2026

Covers the 8 browser-observed findings (B1-B8) and the 8 code-traced findings in `ui-ux-review-2026-11-28.md` (C1-C8). That doc is untracked in the main checkout; copy it into the branch with this plan. Plan only: no application code changed.

## Overlaps (fix once)

| Browser finding | Code finding | Combined fix |
| --- | --- | --- |
| B6 Back loses context | C1 restore exact task | One return-URL slice |
| B7 mixed review units | C3 one review entry point | One count vocabulary slice |
| B5 primary tasks too low, B4 matrix | C8 density | One presentation slice |

## Browser findings

### B1 (High) Source/profile identity mismatch (Tangelo vs `jointangelo`)
- Cause: `assessSourceIdentity` (`lib/competitive-intelligence/source-discovery.ts:204`) runs only in discovery (`source-discovery-server.ts`). `CiService.createSource` (`service.ts:1393`) accepts any URL for a manual or onboarding source with no identity check. `linkedin-snippets.ts` content flows into events unchecked.
- Fix: run `assessSourceIdentity` at `createSource` and on scan of existing sources. Store the verdict in the existing `registerNote`/`monitoringState` fields; avoid a migration unless a column is needed. Verdicts `ambiguous` or `rejected` set `monitoringState` to a held state, so signal and event extraction skip that evidence until a person confirms. Show a "Source may belong to another organisation" warning on the company Sources tab with Confirm and Remove. Backfill existing sources with a one-off scan that only flags, never deletes.
- Tests: pure verdict cases (Tangelo Software vs `jointangelo`); extraction excludes held sources; confirm releases them.
- Open question: the timeline event already accepted from the mismatched source. Offer "Reject events from this source" when the source is flagged. Needs a product call on whether to do it automatically.

### B2 (High) "accepted" plus "AI, unreviewed" with Confirm/Reject
- Cause: `event-modal.tsx:62` prints raw `event.state` ("accepted"). `AutoFiledControls` (`auto-filed-controls.tsx`) adds the "AI, unreviewed" pill beside it. `isAutoFiled` = accepted and `reviewedAt` null. Both are true by design (`auto-filing.ts` header), but the labels read as a contradiction.
- Fix: derive one display state with a shared helper, `reviewStatus(item)` returning `Reviewed`, `Filed by AI, awaiting your check`, `Proposed` or `Rejected`. Use it in the event modal, Signals cards and the narrative card. Replace the "Review state" `Pill` for auto-filed items with a single pill, and relabel the buttons "Confirm filing" and "Reject". Add a one-line hint: "Included in the Timeline until you reject it."
- Tests: helper table; modal renders one status for auto-filed and manual items.

### B3 (High) Captured 404 looks usable
- Cause: `filePreparationStatus` (`lib/dataset-files.ts:241`) returns "Text ready" whenever any text exists; `needsAttention` is `status !== "Text ready"` (`repository.ts:981`). No detector examines captured content. The only challenge-page pattern is inside doc-discovery (`access-policy.ts:141`). `listStatementSourcesPage` has no quality filter, so Ask and Statements include it.
- Fix: add a pure `detectErrorPage({title, text, httpStatus})` in a new `lib/competitive-intelligence/capture-quality.ts` (title or short body matches 404/403/"not found"/"access denied"/challenge, plus low text length). Run it at capture and expose the result to `filePreparationStatus`, which gains a "Looks like an error page" state (`needsAttention: true`). Also gate AI analysis: disable "Run AI analysis" until the person overrides. Exclude flagged evidence from statement sources, Ask selection and extraction, with a "Use anyway" override. Reuse the existing `Needs review` pill tone. Backfill with a read-only scan of stored evidence.
- Tests: detector fixtures (Workiva 404, challenge page, a short but valid page must pass); Dataset attention count; Ask excludes flagged.
- Risk: false positives on short legitimate pages. Keep the override and require two signals (title plus short body).

### B4 (Medium) Matrix cramped, card stretches
- Cause: `app/(rail)/context/page.tsx:144` puts `ThinkingPoints` and `MatrixCard` in `grid lg:grid-cols-3`, so the matrix gets one third and `align-items: stretch` makes the card as tall as its neighbour. `MatrixCard` (`:219`) has no minimum column width.
- Fix: make the matrix a full-width row below Thinking Points, `items-start`, with `min-w-[5.5rem]` heading cells, wrapped headings (`break-words`, two-line clamp with `title`) and a sticky row-label column inside the existing `overflow-x-auto`.
- Verify in the browser at 1280px, tablet and mobile with 8+ companies.

### B5 (Medium) Primary tasks too far down
- Dataset Files: `FilesWorkbench` (`files-workbench.tsx`) places upload and email capture before the list. Move the list and filters first; fold upload and "Captured emails" into a collapsed `details` or a compact "Add files" button, open by default when there are no files or when the URL carries `?add=1`.
- Timeline: `timeline-tab.tsx:168` renders `NarrativeCard` (publishing stats) before `TimelineCanvas`. Put the canvas first; make stats a collapsed section below.
- Ask: `statements-workbench.tsx:190-213` stacks long disclosure copy before the question field. Put the field and Ask button first; move disclosure and coverage text into a "How this works" `details` below the field, keeping the cost line visible as one short sentence.
- Keep deep links (`?update=`, `?event=`) opening the relevant section.

### B6 (Medium) Back from evidence lands in Exploration
- Cause: `evidence/[evidenceId]/page.tsx:89` hard-codes `back={{ href: "/exploration?tab=evidence" }}`. `files-workbench.tsx:1020` and `:813` use plain `<a>` without `returnTo`, so `BackLink` (`working-context.ts`) has nothing to restore. `UI_PATH` also omits Issue Center, Dashboards and Settings (C1).
- Fix: change both links to `WorkingContextLink` (adds `returnTo`); keep the hard-coded href only as the fallback. Preserve the Files selection and filters by writing them to the URL (`?file=<id>&attention=1&...`). Then do C1 in full.
- Acceptance: Dataset Files, preview, evidence detail, Back returns to the same filtered list with the file selected. Restoring scroll position is best effort via an anchor to the selected row.

### B7 (Medium) "3 to review" vs "4 pending"
- Cause: `dataset/page.tsx:149-218` counts `awaiting_review` operations (sets); the company page (`companies/[companyId]/page.tsx:100,162,170`) sums `pendingCount` of suggestions inside those sets. Different units, similar wording. Repeated suggestions across sets are not consolidated.
- Fix: label by unit everywhere: "3 sets to review" on the dataset list; "4 decisions in 3 sets" on the company page. Put one helper `reviewCountLabel({sets, decisions})` in `lib/competitive-intelligence/profile-review-queue.ts`, used in the dataset list, company page, header indicator and Issue Center. For repeats, group identical proposals (same kind and normalised text) in the queue, showing "Proposed in 2 sets" and applying one decision to all copies. This is the larger piece; ship the labels first and consolidation as a follow-up with a test on `companyProfileReviewQueue`.

### B8 (Medium) Auto monitoring without sources
- Cause: `regulators-tab.tsx:120-143` builds status from `cadence` alone. With cadence on and zero enabled sources it still prints "Scan: <cadence>" and "Next: ...". The scheduler logs "No enabled sources to check" (`service.ts:2133`), visible only in settings.
- Fix: in the card, when `channels.length === 0` and cadence is not `off`, replace the badge with a warning pill "Not monitoring: add sources" linking to Manage sources (`/competitive-intelligence/companies/<id>`), and use the same text for `scanStatus` and the settings modal. The `sources` list can be null (unavailable): keep the existing "unavailable" state rather than claiming "not monitoring". Apply the same rule to the competitor company card if it shows a cadence.
- Tests: card state for (cadence on, no sources), (cadence on, sources), (off), (sources unavailable).

## Code-traced findings (from the review doc)

Keep its own ordering. Merge with the browser items as follows.

- Slice 1, navigation: C1 plus B6. Also exact relation filters and honest empty states from C4's small fixes.
- Slice 2, data correctness and trust: B1, B2, B3, B8, then C2 (regulation research after Track), C3 plus B7 (single review entry point, unit labels), C4 pagination, C5 link freshness.
- Slice 3, presentation: B4, B5, C8, C6, C7.

## Suggested PR sequence (each independently shippable, target main)

1. Return paths: B6 plus C1.
2. Review language: B2 plus B7 labels, then B8 card state (small, copy and state only).
3. Capture quality: B3 detector, status, analysis and Ask exclusion.
4. Source identity: B1 gating and warnings.
5. Layout: B4 and B5.
6. B7 consolidation, then C2, C3, C4, C5, C6, C7.

## Cross-cutting

- Migrations, if any (B1 held-source state, B3 flag), must continue numbering after 0061 and include probes per the merge rules.
- Each PR needs a populated-data browser walk (desktop and mobile) before closing, as the review doc requires.
- Do not describe unfinished backend work (relative dates, scan recommendations, source/English toggle) as shipped.
