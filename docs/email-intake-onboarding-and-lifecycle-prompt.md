# Implementation prompt: Email Intake — Onboarding, sender verification & lifecycle emails

Implement roadmap item 4 for the Email Intake module in the current P2000OS
repository:

> Onboarding, sender verification, and lifecycle emails: restore the existing
> verified-address list/add/resend/disable UI onto real
> `ei_verified_email_addresses` rows, retire the temporary forwarder bypass,
> present Settings as an explicit verify → alias → optional allow-list → done
> sequence, add a capture-address vCard download and a one-time "email me the
> guide" action, add three triggered lifecycle emails, simplify Inbox, and add
> forwarding-note guidance copy.

Phase 2/3/4 ingestion, parsing, and preview backends are deployed and
live-verified. This phase is Settings UI, onboarding presentation, and
outbound lifecycle email — it does not touch ingestion, parsing, or preview
generation, and must not regress any of them.

## Outcome

1. `/email-intake/settings` presents onboarding as four visually distinct,
   always-legible steps: (1) verify an email address, (2) get your personal
   `{handle}.{suffix}@{domain}` alias, (3) optionally allow-list additional
   sender addresses, each independently verified, (4) done — with an optional
   "email me the guide" action and a "save to address book" (vCard) download.
2. The real verified-address list, add-address form, and resend/disable row
   actions are wired to live `ei_verified_email_addresses` data again. The
   temporary hardcoded bypass is gone, without breaking mail from the two
   addresses it currently allows.
3. Three triggered, idempotent outbound emails exist: a short guide sent after
   an address is first verified, a first-upload confirmation explaining that
   review/validation still matters, and a nudge sent once when at least half of
   a user's logged emails need review.
4. Inbox loses the "Search email" / "Capture forward" header actions and the
   "Forward into Email Intake" section; Search is untouched.
5. Capture guidance copy tells users to add a short note about why a forward
   matters (what campaign/persona/product it relates to) above the forwarded
   message.

## Current state to verify before editing

Do not trust this summary once you start editing — re-read the files and
re-check the linked Supabase project's schema/data before writing code.

- `app/email-intake/settings/page.tsx` currently renders a **temporary stub**:
  a static list from `TEMPORARY_ALLOWED_FORWARDERS` instead of the real
  verified-address table. The removed real UI (list table, `Badge` status,
  `VerifiedAddressRowActions`, `AddVerifiedAddressForm`) still exists, unused,
  in `components/email-intake-settings-actions.tsx`. Commit `111f0a8`
  ("Temporarily allow pending email forwarders") shows the exact prior JSX if
  you need a reference for what "restore" means — treat it as a starting
  point, not a mandate to reintroduce verbatim, since the new step layout
  changes this section's presentation.
- `supabase/functions/_shared/temporary-forwarder-allowlist.ts` exports
  `isTemporarilyAllowedForwarder` / `canProcessForwardingSender`, imported by
  `supabase/functions/postmark-inbound/index.ts`. Today a sender is processed
  when `hasEnabledAddress && (isVerified || isTemporarilyAllowedForwarder(email))`.
  The two hardcoded addresses are the account owner's real test senders
  (`yasinsky.dv@gmail.com`, `dmitriy@ctrlprint.se`) used during functional
  testing. Removing the bypass without backfilling real verification would
  quarantine mail that currently works.
- `ei_verified_email_addresses` (migration `20260804082453_ei_core_schema.sql`)
  already has `is_verified`, `verified_at`, `disabled_at`, and a partial unique
  index on `email_normalized` for non-disabled rows (one active claim per
  address across all tenants). RLS already restricts rows to their owner.
- `lib/supabase/email-intake.ts` (`createAndSendAddressVerification`,
  `consumeAddressVerificationToken`) and migration
  `20260804084445_ei_email_verifications.sql` already implement the full
  secret-link verification flow (24-hour token, hashed, one-time use). The
  `app/email-intake/verify-address/route.ts` handler already consumes it.
  This is the "authorizes with an email and secret link" mechanic from the
  product brief — it is built; do not design a second one.
- `app/api/v1/email-intake/settings/addresses/route.ts` (create + send
  verification), `.../[addressId]/resend/route.ts`, and
  `.../[addressId]/disable/route.ts` already exist and are session-authenticated.
- `lib/postmark/send.ts` (`sendPostmarkEmail`) is the only outbound-email
  primitive today, used solely for the verification email. It requires
  `POSTMARK_SERVER_TOKEN` and `POSTMARK_VERIFICATION_FROM_EMAIL`. Reuse it for
  the three new lifecycle emails rather than adding a second client.
- `ei_capture_handles` and `components/email-intake-settings-actions.tsx`'s
  `CaptureAddressManager` already implement the alias (username) system,
  `set_ei_capture_handle` RPC, reserved-name checks, and format validation in
  `supabase/functions/_shared/capture-address.ts`. Reuse this component; do not
  rebuild alias selection.
- `app/email-intake/page.tsx` (Inbox) currently renders `PageHeader` actions
  "Search email" (`/email-intake/search`) and "Capture forward" (`#capture`),
  plus a `Section title="Forward into Email Intake"` with an `id="capture"`
  callout. `/email-intake/search` itself is unaffected and keeps its own entry
  point via the Section's "Search all →" link — removing the header button
  does not remove search functionality.
- No lifecycle/notification-tracking table exists yet. Sending an email is not
  idempotent today beyond the verification flow's one-time token.
- `docs/email-intake-release-notes.md` documents the release-note rule (what
  changed / why / goal) and the ordered roadmap (this is item 4). Follow that
  rule when this phase actually ships — do not write the release-note entry
  until the work is real and verified.

## Approved architecture and product decisions

### 1. Retire the temporary bypass with a backfill, not a silent removal

Before deleting `temporary-forwarder-allowlist.ts` and its import in
`postmark-inbound`, add a one-time migration or idempotent script that, for
each address in `TEMPORARY_ALLOWED_FORWARDERS`, ensures a matching
`ei_verified_email_addresses` row exists with `is_verified = true` and
`verified_at` set for the correct `user_id` (the existing account owner).
Confirm the exact owner `user_id` and current row state in the linked Supabase
project before writing it — do not guess. Only after that backfill is applied
and confirmed should `canProcessForwardingSender` collapse to
`hasEnabledAddress && isVerified`, and the temporary module and its test file
(`tests/email-intake-capture-address.test.ts` references) be removed.

### 2. Settings becomes an explicit four-step sequence

Restructure `/email-intake/settings` into ordered, visually separated steps
using the existing visual language (`Section`, `Badge`, `email-settings-callout`
patterns) rather than introducing a new design system:

1. **Verify an address** — the existing add/verify flow
   (`AddVerifiedAddressForm`, per-row `VerifiedAddressRowActions`, status
   `Badge`), reconnected to live `ei_verified_email_addresses` rows (list,
   verified/pending state, resend, disable). This step is required and always
   shown.
2. **Your alias** — the existing `CaptureAddressManager`. Always shown; make
   clear it depends on having at least one verified address if that is true in
   the current data model (confirm whether an alias can exist before any
   address is verified — if so, present them as parallel rather than strictly
   sequential, and say so honestly in the copy).
3. **Allow-list more senders (optional)** — reuse the same add-address
   component to let the user register additional addresses (a work email,
   newsletter-only inboxes, etc.), each independently verified through the
   same secret-link flow. Present as optional and skippable.
4. **Done** — a short completion state offering:
   - a one-time **"Email me a short guide"** action, visible on hover over an
     allow-listed address row (or as a persistent secondary action if hover
     affordances are impractical server-side — use a clearly labeled button
     rather than relying only on `:hover` for an action that must also be
     keyboard/touch accessible), which sends the guide email
     (`sendPostmarkEmail`) and is disarmed after first use per user
     (persist a boolean/timestamp so it cannot resend indefinitely);
   - a **"Save to address book"** action that downloads a `.vcf` file
     containing the user's current capture address as an email contact (see
     §4).

Keep the existing "Who can see what you send here" privacy section; do not
remove real security-relevant copy to make room for the new steps.

### 3. Lifecycle emails are triggered, idempotent, and narrowly scoped

Add a minimal `ei_lifecycle_emails` (or similarly named) table recording, per
user and per email type, whether/when it was sent — this is the idempotency
guard for all three emails below. Do not rely on best-effort application logic
alone to prevent duplicate sends; make the guard a unique constraint (e.g.
unique on `(user_id, email_type)` for one-time emails).

- **Post-verification guide** — sent once when a user's *first* address
  becomes verified (either the primary or an allow-listed one, whichever is
  first chronologically). Explains how to forward evidence and that a short
  note above the forwarded message helps the assistant recognize campaigns,
  personas, and products.
- **First-upload confirmation** — sent once, the first time a forwarded email
  successfully reaches `ei_emails` for that user (any parsing status). Explains
  that verification/validation/context steps in Review are what make the
  captured intelligence usable.
- **Half-needs-review nudge** — sent once per crossing: when
  `needs_review_count / total_count >= 0.5` across the user's all-time
  `ei_emails`, computed after the trigger event, and not already sent for the
  *current* crossing. If the ratio later drops below 0.5 and crosses 0.5
  again, it may send again — track a "currently above threshold" boolean or
  the ratio at last send so you do not resend on every subsequent email while
  still above 50%.

Trigger these from the same place normalized email rows are created/updated
(the existing parser/processor path or a thin follow-up check called from
there), not from a new polling job. Sending failures must not fail or roll
back ingestion/parsing — log and treat as best-effort, consistent with how
preview failures never affect parsing status today.

### 4. Address-book export is a static, local operation

Generate the `.vcf` file content in application code (no third-party
contacts API): `FN`, `EMAIL`, and a short `NOTE` describing what the address
is for. Serve it as a downloadable response with an appropriate
`Content-Disposition` and `text/vcard` content type. No network call, no
stored file, no external service.

### 5. Inbox simplification is copy/markup only

In `app/email-intake/page.tsx`, remove the "Search email" and "Capture
forward" `PageHeader` actions and the entire "Forward into Email Intake"
`Section`. Leave the metrics grid, the Inbox `Section`/`EmailList`, and the
roadmap banner untouched. Do not remove the ability to reach Search — the
existing "Search all →" link inside the Inbox `Section` already covers that,
confirm it still renders correctly once the header action is gone.

### 6. Forwarding-note guidance is copy, not a new mechanism

Add short in-product copy (Settings step 1/4 completion area and/or the
Inbox/Detail empty states) encouraging users to write, above the forwarded
message, why it matters and what it relates to (campaign/persona/product).
This is guidance text only in this phase — it does not require new schema;
the existing `ei_annotations` note capture already stores whatever text the
user includes above the forward.

## Required implementation scope

### A. Backfill and bypass removal

1. Confirm the current owner `user_id` and the exact state of
   `ei_verified_email_addresses` rows for the two temporarily-allowed
   addresses in the linked Supabase project.
2. Add an idempotent migration/script that verifies (or inserts and verifies)
   those rows.
3. Simplify `canProcessForwardingSender` (or inline its logic) to
   `hasEnabledAddress && isVerified` and delete
   `supabase/functions/_shared/temporary-forwarder-allowlist.ts` and its
   direct references.
4. Update `tests/email-intake-capture-address.test.ts` (or the relevant test
   file) to drop the temporary-allowlist assertions and, if useful, add a
   regression test proving an unverified-but-enabled address is quarantined.

### B. Settings UI

1. Reconnect the real verified-address list/add/resend/disable UI to
   `ei_verified_email_addresses` queries (mirroring the pre-stub query in
   commit `111f0a8`'s parent, adapted as needed).
2. Restructure the page into the four-step layout described above, reusing
   `Section`/`Badge`/existing CSS classes; add new className hooks only if the
   existing style vocabulary cannot express the step separation.
3. Add the one-time "email me the guide" action (server route + idempotency
   flag) and the vCard download route/action.
4. Update `app/globals.css` only as needed for the new step layout; do not
   introduce a new visual system.

### C. Lifecycle emails

1. Add the `ei_lifecycle_emails` (naming your choice, keep the `ei_` prefix)
   migration with RLS consistent with other Email Intake tables.
2. Add a small server-side module (e.g. `lib/email-intake/lifecycle-emails.ts`)
   with one function per email type, each idempotent via the new table and
   using `sendPostmarkEmail`.
3. Wire the three triggers at the appropriate existing call sites (address
   verification consumption, first successful email persistence, and
   post-persistence review-ratio check).

### D. Inbox and copy

1. Simplify `app/email-intake/page.tsx` as described.
2. Add the forwarding-note guidance copy.

## Verification

- Existing Email Intake unit/integration tests, lint, and strict TypeScript
  must continue to pass; update tests touched by the bypass removal.
- Add focused tests for: backfill idempotency, lifecycle-email idempotency
  (each type sends at most once per its stated condition), vCard content, and
  the simplified sender-authorization predicate.
- Manually verify in the linked non-production project that the two
  previously-bypassed senders still work after the backfill and bypass
  removal, that adding/verifying/disabling an address works end-to-end
  through the restored UI, and that each lifecycle email fires exactly once
  under its trigger condition.
- Do not mark this phase released until the release-note "what changed / why
  / goal" entry can be written truthfully against verified behavior, per the
  rule in `docs/email-intake-release-notes.md`.
