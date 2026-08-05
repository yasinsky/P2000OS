# Implementation prompt: Email Intake — Review intelligence

Implement roadmap item 5 for the Email Intake module in the current P2000OS
repository:

> Review intelligence: wire the already-deployed Phase 4 sanitized-HTML/PNG
> artifacts into Email Detail as a "screenshot", add selectable-text inline
> comments on the original email with a hide/show/edit/delete state, and add a
> versioned, evidence-cited AI summary/context/next-steps generator plus a
> human-in-the-loop chatbot, both through the existing AI Reasoning Router.

This phase only adds Detail-page review tooling and its supporting AI/schema
work. It must not change ingestion, parsing, correction, preview generation,
or Inbox/Search behavior, and must not weaken the "raw source is authoritative,
corrections/comments never rewrite it" guarantee that runs through the rest of
this module.

## Outcome

On `app/email-intake/emails/[emailId]/page.tsx`, in addition to everything
already there (which must keep working unchanged: your note, original email,
field provenance, source traceability, processing history, manual correction,
correction history):

1. A **screenshot** control that, on explicit user action, fetches a
   short-lived signed link for the email's current `record_png` preview
   artifact and displays it — or a clear pending/failed state when no
   completed artifact exists yet.
2. **Inline comments on the original email**: the user can select text in the
   original body and attach a comment to it; comments are saved immediately
   but collapsed/hidden from the default Original-email view behind a
   show/hide toggle, and can be edited or deleted once shown. The user can
   also extend "Your note" and save the addition as a new, separate note
   entry.
3. A **Save** action that persists any pending note/comment edits without
   calling AI, and a **Save and update summary** action that does the same
   and then (re)generates a versioned AI summary.
4. An **AI summary panel** showing the current summary, its relationship
   context (what it may relate to — campaign/persona/product), and suggested
   PMM next steps, each generated from the email body, note(s), and comments,
   with deterministic evidence grounding and full version history.
5. A **human-in-the-loop chatbot** scoped to one email: it can answer
   questions and surface facts it finds in the body/note/comments, and offer
   one-click "save as comment" actions for its suggestions, but it never
   writes to the database on its own.

## Current state to verify before editing

Re-read these files and re-check the linked Supabase schema before writing
code — do not trust this summary once you start.

- `app/email-intake/emails/[emailId]/page.tsx` is the target page. It renders,
  in order: header actions, status/confidence, a two-column
  `email-source-grid` ("Your note" / "Original email"), a two-column
  `email-detail-grid` ("Field provenance" / "Source traceability"),
  "Processing history", "Manual correction", and "Correction history". Keep
  "Your note" and "Original email" where they are; add new sections around
  them rather than restructuring the existing grid.
- `SupabaseEmailIntakeRepository` (`lib/email-intake/supabase-repository.ts`)
  and `lib/email-intake/types.ts` define the shape `getEmail()` currently
  returns (subject, sender fields, `bodyText`, `noteText`, candidates,
  corrections, jobs, checksum, etc.). Extend this repository/type rather than
  querying Supabase ad hoc from the page component, consistent with the rest
  of the module.
- `lib/email-intake/preview-signed-link.ts` and the Phase 4 migrations
  (`ei_preview_generations`, `ei_preview_artifacts`) already implement signed,
  60-second, owner-authorized links for `sanitized_html` and `record_png`
  artifacts. Confirm the exact current signing entry point (route or
  function) before wiring the UI — `docs/email-intake-phase-4-safe-previews-prompt.md`
  documents the original design (`POST /api/v1/email-intake/emails/{emailId}/previews/{artifactType}/signed-link`),
  but check what actually exists on disk today.
- The "Supabase UI cutover" (see `docs/email-intake-release-notes.md`, 4 August
  2026 entry) means Detail is already fully Supabase-backed — the earlier
  "do not disguise the D1/Supabase boundary" caution in the Phase 4 prompt no
  longer applies; every visible email here is Supabase-backed.
- `ei_annotations` (`db/schema.ts`, `emailIntakeAnnotations`) already supports
  multiple rows per email (indexed on `emailId, createdAt`, no uniqueness
  constraint), each with `noteText`, `noteContentHash`, and `source`. Extending
  the note by saving "as a new comment" fits this table with a new `source`
  value (e.g. `user_supplement`) — confirm the Supabase-side equivalent table
  and its RLS before adding a new row kind.
- No table exists yet for text-anchored body comments, chat messages, or
  versioned AI email analyses — all three need new Supabase migrations with
  RLS matching this module's existing owner-only pattern (see
  `ei_corrections`, `ei_preview_generations` for the house style: `user_id`,
  service-role-only where appropriate, tenant-consistency checks).
- `lib/ai-routing` (`docs/ai-reasoning-router.md`) is the only sanctioned way
  to call a model. `lib/competitive-intelligence/analysis.ts` is the concrete
  reference implementation for **this phase's summary generator**: it builds
  an `AiTaskRequest`, versions the result (`repository.nextAnalysisVersion`,
  `supersedesId`), deterministically validates every model claim against real
  evidence text before accepting it, and stores an explicit `unresolved`
  status with reason when validation or execution fails rather than
  fabricating a result. Mirror this pattern; do not invent a second one.
- `lib/ai-routing/contracts.ts` defines `taskKinds` (`summarization`,
  `reasoning`, `generation`, `extraction`, etc.) and
  `DataSensitivity = "public" | "internal" | "confidential" | "restricted"`.
  Competitive Intelligence evidence is public web content and uses `"public"`.
  Forwarded personal/business email is not public — use `"confidential"` for
  every task this phase submits.
- `docs/email-intake-release-notes.md` has the release-note rule (what
  changed / why / goal) — do not write that entry until this phase is real
  and verified end-to-end.

## Approved architecture and product decisions

### 1. Screenshot reuses Phase 4 artifacts; it does not add a new capture path

Add a Detail-page action that, only on explicit click (never during server
render or prefetch), requests a signed link for the current generation's
`record_png` artifact and renders it as an `<img>` inside the existing
"Original email" section or a new adjacent "Screenshot" section — your call,
but keep "Original email" itself visually unchanged. Handle and clearly label
every state: no generation yet, `processing`, `failed`/`dead_letter` (with a
"Retry" affordance that just re-requests the signed link rather than
re-triggering generation logic you have not touched), and `completed`. Do not
embed the `sanitized_html` artifact in an unsandboxed way; if you show it at
all, use the `<iframe sandbox="">` pattern already specified in the Phase 4
prompt. Do not change anything about how previews are generated, retried, or
stored.

### 2. Body comments are anchored to a snapshotted quote, not live offsets

Add `ei_email_body_comments` (owner-RLS, `id`, `email_id`, `user_id`,
`quoted_text` — the exact selected substring, captured at comment-creation
time — `start_offset`/`end_offset` for redisplay convenience, `comment_text`,
`is_hidden` boolean defaulting to `true`, `created_at`, `updated_at`,
soft-delete via `deleted_at` rather than hard delete so comment history used
by a prior AI summary generation stays inspectable).

Because `ei_emails.bodyText` does not change after parsing (only `subject`,
sender, and `sentAt` are correctable today), offsets stay valid; still store
`quoted_text` so a future body correction cannot silently misattribute a
comment, and treat an offset/quote mismatch on render as "quote not found in
current body" rather than crashing.

**Default view behavior**: comments are recorded immediately on save (so no
input is ever lost) but the Original-email body renders unchanged by default;
a separate "Comments" list (count badge, expand/collapse) shows each comment's
quoted excerpt and text with edit/delete actions. Do not attempt live
in-place text highlighting inside the `<pre>` body in this phase — with
plain-text rendering and potentially several comments, overlapping inline
highlighting is a meaningfully harder problem than the product ask requires.
If true inline highlighting is wanted later, treat it as a follow-up, not part
of this scope.

Add a small client component for selection capture: on `mouseup`/`selectionchange`
within the original-email `<pre>`, compute the selection's character offsets
relative to that element's text content, show a small "Add comment" popover,
and POST to a new route (e.g.
`POST /api/v1/email-intake/emails/{emailId}/comments`). Reject empty/whitespace
selections and comments over a sane bounded length server-side.

### 3. Note extension is a new annotation row, not an edit

Add a "Add to your note" control near the existing "Your note" panel. Saving
it inserts a new `ei_annotations` row (or its Supabase equivalent) with
`source = "user_supplement"` through a new route
(`POST /api/v1/email-intake/emails/{emailId}/notes`). Never edit or delete the
original forwarding-note row; the panel should render all note rows for the
email in order, with the original forwarding note clearly distinguished from
supplements, consistent with "never merged into the original message body".

### 4. Save vs. Save and update summary

- **Save** persists any pending comment/note-draft state already captured by
  the routes above (if your UI batches edits client-side before submitting,
  make this button flush that batch) and shows an in-UI confirmation. It does
  not call the AI Reasoning Router.
- **Save and update summary** performs the same persistence, then submits one
  new `AiTaskRequest` (see §5) and creates a new analysis version. Both
  actions must be safe to click repeatedly (idempotent persistence; a fresh
  analysis version each explicit "update summary" click, not a duplicate for
  an accidental double-click within the same pending request — guard with a
  pending/in-flight state client-side and, ideally, a short server-side
  debounce keyed on email + user).

### 5. Versioned, evidence-cited AI summary — mirrors the CI analysis pattern

Add `ei_email_analyses` (owner-RLS): `id`, `email_id`, `user_id`, `version`
(monotonic per email, like CI's `nextAnalysisVersion`), `status`
(`completed` | `unresolved`), `output` (JSON: `summary` string, `context`
string or small structured tags, `nextSteps` array of `{ text, basis }`,
`keyFacts` array of `{ text, source: "body" | "note" | "comment", quote }`),
`confidence`, `instructionVersion`, `schemaVersion`, `taskId`, `feedbackToken`,
`providerId`, `modelId`, `policyVersion`, `unresolvedReason`, `supersedesId`,
`generatedAt`.

Build the `AiTaskRequest` with:

- `moduleId: "email-intake"`, `taskKind: "summarization"`,
  `dataSensitivity: "confidential"`, `qualityTier: "standard"` (adjust only
  with a stated reason), `outputFormat: "structured"` with an explicit
  `outputSchema`, `requiresJsonSchema: true`;
- `input` built only from this email's canonical `bodyText`, all visible
  (non-deleted) note rows, and all visible (non-deleted) body comments —
  never from other users' emails or other tenants' data;
- instructions that ask for a short summary of what the email is, its likely
  relationship to a campaign/persona/product (using note/comment hints when
  present, and saying so plainly when there are none), and a bounded list of
  concrete next steps, each grounded in a specific quoted span from the body,
  a note, or a comment.

Before accepting output, deterministically verify every `keyFacts[].quote`
and `nextSteps[].basis` (when present) is a verbatim substring of the actual
body/note/comment text it claims to come from — the same spirit as CI's
`validateStructuredAnalysisOutput`. Reject and mark `unresolved` with a stable
reason if validation fails, a required field is missing, or the router itself
returns anything other than `completed`/`completed_with_warnings`. Do not
fabricate a summary when the task is unresolved; keep showing the latest
`completed` version (if any) alongside a clear "could not update" state.

### 6. Chatbot is suggestion-only in v1

Add `ei_email_chat_messages` (owner-RLS): `id`, `email_id`, `user_id`,
`role` (`user` | `assistant`), `content`, `suggested_comment_text` (nullable —
set only when the assistant proposes a specific fact worth saving),
`ai_task_id` (nullable, assistant messages only), `created_at`.

Each user turn submits an `AiTaskRequest` with `taskKind: "reasoning"` (or
`"generation"` if that fits your prompt shape better),
`dataSensitivity: "confidential"`, `latencyPreference: "interactive"`, input
built the same way as §5 (body + visible notes + visible comments) plus the
recent chat turns for this email, and instructions that require the model to
answer strictly from that input and say explicitly when something is not
present rather than guessing. Render a "Save as comment" button next to any
assistant message that carries `suggested_comment_text`; clicking it calls the
same comment-creation route from §2 with that text pre-filled for the user to
confirm/edit before submitting. The chatbot must never call a
comment/note/correction-writing route itself — every write stays behind an
explicit user click, per the human-in-the-loop decision for this phase.

## Required implementation scope

### A. Migrations

Add one migration (or a small ordered set) creating `ei_email_body_comments`,
`ei_email_chat_messages`, and `ei_email_analyses`, each with owner-only RLS
consistent with the rest of this module, foreign keys to `ei_emails`/`auth.users`,
appropriate indexes (`email_id, created_at` at minimum), and soft-delete where
specified above.

### B. Repository and types

Extend `lib/email-intake/types.ts` and
`lib/email-intake/supabase-repository.ts` with the new reads (body comments,
chat history, current + prior analysis versions) needed by the Detail page,
following the existing method/shape conventions in that file.

### C. API routes

Add routes for: create body comment, edit/hide/show/delete body comment,
create note supplement, request preview signed link (if not already exposed
exactly this way), submit chat turn, and trigger summary regeneration
("Save and update summary"). Every route must authenticate via
`createSupabaseServerClient()` + `auth.getUser()` and operate only through the
caller's RLS-scoped client, matching every existing Email Intake route.

### D. AI integration

Add a small server-side module (e.g. `lib/email-intake/analysis.ts`) that
builds the summary `AiTaskRequest`, validates output, and persists a new
`ei_email_analyses` version — structured like
`lib/competitive-intelligence/analysis.ts`. Add a parallel small module for
chat turns that calls the router per-turn and persists both sides of the
exchange.

### E. Detail page and components

Add the screenshot control, comments list + selection-capture component, note
supplement control, Save / Save-and-update-summary actions, the AI summary
panel (with version history, at minimum "generated at" + "unresolved" states),
and the chat panel — as new components under `components/`, following the
existing naming (`email-intake-*`) and composed into
`app/email-intake/emails/[emailId]/page.tsx` without disturbing the existing
sections named in the Outcome above.

## Verification

- Lint, strict TypeScript, and the full test suite must keep passing; add
  focused unit tests for: comment creation/hide/show/delete, note-supplement
  insertion, the deterministic quote-validation logic for both the summary
  generator and (if it suggests facts) the chatbot, and analysis versioning
  (`supersedesId` chains, `unresolved` never overwriting the latest completed
  version).
- Add an integration or scripted drill (mirroring
  `scripts/verify-email-intake-phase-4.mjs`'s style) that, against the linked
  non-production project, creates a real email, adds a body comment and a note
  supplement, triggers "Save and update summary", and confirms a new
  `ei_email_analyses` row with grounded citations, correct versioning, and RLS
  denial for a second tenant.
- Confirm the screenshot control never fetches a signed link during server
  rendering, prefetch, or on page load without a user click, and that it
  correctly reflects processing/failed/completed preview states without
  triggering new preview generation.
- Do not write the release-note entry for this phase until it is genuinely
  shipped and verified, per the rule in `docs/email-intake-release-notes.md`.
