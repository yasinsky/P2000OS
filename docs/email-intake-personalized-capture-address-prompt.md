# Implementation prompt: Email Intake — personalized capture address, secure attachments & plain-language settings

Implement this as a focused follow-up to the deployed Email Intake backend
(Phases 2–4 are live-verified per [docs/email-intake.md](../docs/email-intake.md)
and [docs/email-intake-release-notes.md](../docs/email-intake-release-notes.md)).
This work does not have a roadmap phase number: it reworks the existing
**Settings** screen (`/email-intake/settings`) and the inbound-address/attachment
layer it controls, without touching parsing, previews, or the D1/Supabase UI
boundary described elsewhere.

## Why this prompt exists

The Settings screen currently issues an opaque hex token
(`capture+3f2a...@inbound.pmm.zone`) and describes the security model in
infrastructure language ("Supabase Auth + Row-Level Security"). A screenshot of
the live screen shows three problems to fix together:

1. The address is not memorable or presentable — a user can't confidently give
   it to a colleague or put it in a signature the way they would `hi@company.com`.
2. "Inbound token" and "Workspace boundary" read like internal engineering
   labels, not something a marketer or sales manager configuring this
   themselves would understand or trust.
3. The token-issued panel has a real CSS bug: the just-rotated token box and
   the persisted "current token" box visually overlap (see the attached
   screenshots — `9738` painting over the line above it, and the full-token
   code block painting over the sentence above and below it).

## Current state to verify before editing

Do not trust this summary once code changes are underway — re-read every file
below and re-check the linked Supabase project before writing migrations.

- [app/email-intake/settings/page.tsx](../app/email-intake/settings/page.tsx) — server
  component rendering "Inbound token", "Workspace boundary", and "Verified
  forwarding addresses" from `ei_inbound_tokens` and `ei_verified_email_addresses`.
- [components/email-intake-settings-actions.tsx](../components/email-intake-settings-actions.tsx) —
  client components: `GenerateInboundTokenButton` (renders the just-issued
  token panel), `AddVerifiedAddressForm`, `VerifiedAddressRowActions`. The
  issued-token panel keeps its own local state across `router.refresh()`, so
  it renders *alongside* the server-rendered "current token" panel — that,
  combined with the CSS bug below, is what produces the overlap in the
  screenshot.
- [app/globals.css](../app/globals.css) — `.email-setting-state code` (around
  line 1276) sets `width: 100%`, `padding: 10px`, `border-radius`, and a dark
  background directly on a `<code>` element that is nested inline inside a
  `<p>` alongside other text. `<code>` is inline by default, so the padded,
  backgrounded box does not reserve vertical space and paints over the lines
  above/below it. This is the exact bug in the screenshots — fix it by giving
  the address its own block-level element, not by fighting inline layout with
  more CSS.
- [supabase/functions/postmark-inbound/index.ts](../supabase/functions/postmark-inbound/index.ts) —
  `extractInboundToken` reads `MailboxHash`, or a `capture+X` / bare `X` local
  part, hashes it with SHA-256, and looks up `ei_inbound_tokens.token_hash`.
  Unverified senders are quarantined (`status = 'quarantined'`,
  `quarantine_reason = 'UNVERIFIED_FORWARDER'`) and never enqueue a parse job —
  **this is the actual security boundary**, not the secrecy of the address
  local part. Confirm this behavior is unchanged before assuming the address
  can safely become human-guessable.
- [supabase/migrations/20260804082453_ei_core_schema.sql](../supabase/migrations/20260804082453_ei_core_schema.sql) —
  `ei_profiles` (`id`, `display_name`, no handle yet), `ei_verified_email_addresses`,
  `ei_inbound_tokens` (`token_hash`, `token_hint`, `status`, `rotated_at`,
  `disabled_at`), `create_ei_inbound_token()` RPC (`security definer`, issues a
  24-byte random hex token, disables the prior active row, returns the raw
  token once).
- [supabase/functions/_shared/mime-parser.ts](../supabase/functions/_shared/mime-parser.ts) —
  `detectContentType` only sniffs PDF/PNG/JPEG/GIF/ZIP magic bytes; anything
  else becomes `application/octet-stream` **and is still preserved** — there is
  currently no allowlist that rejects a dangerous attachment. `ATTACHMENT_LIMITS`
  enforces size only (25 MiB/file, 50 MiB/email).
- [supabase/migrations/20260804120000_email_intake_phase_3_structured_parsing.sql](../supabase/migrations/20260804120000_email_intake_phase_3_structured_parsing.sql) —
  `ei_attachments` schema, `enforce_ei_attachment_limits()` trigger (size only).
- [app/api/v1/email-intake/settings/token/route.ts](../app/api/v1/email-intake/settings/token/route.ts) —
  the only server route touching the RPC; calls `create_ei_inbound_token()` and
  returns the raw token once.
- Confirm the linked Supabase project's actual Postmark **Server → Inbound
  Message Stream** domain/MX configuration before assuming any new address
  format will actually receive mail (see the domain decision below). Do not
  invent a working `pmm.zone`-root inbound route if only `inbound.pmm.zone` is
  provisioned.
- The visible Email Intake application (Inbox/Search/Review/Detail) still reads
  D1, per the existing documented boundary. Nothing in this prompt changes
  that; Settings is Supabase-backed today and stays that way.

## Approved product and architecture decisions

### 1. Replace the opaque token with a personalized, permanent capture address

Every user gets one live address of the form:

```text
{handle}.hi@{captureDomain}
```

for example `dimitriy.hi@pmm.zone`. `handle` is a short, user-chosen or
auto-assigned slug (not a secret) that replaces the random hex token as the
thing users read, say, and paste into a forwarding rule or signature.

**Security boundary stays where it already is.** The address becoming
guessable is acceptable *only* because unverified senders are already
quarantined instead of processed (confirmed above). Do not weaken that check
as part of this work, and call this out explicitly in the PR/description so a
reviewer doesn't mistake the address for a secret.

### 2. Domain/suffix are configurable; do not assume DNS is ready

Add two environment variables read the same way `POSTMARK_INBOUND_DOMAIN` is
today:

- `POSTMARK_CAPTURE_DOMAIN` — the domain shown/used in the address, defaulting
  to the existing `POSTMARK_INBOUND_DOMAIN` (or its own fallback
  `inbound.pmm.zone`) if unset.
- `POSTMARK_CAPTURE_SUFFIX` — defaulting to `"hi"`.

The address is always `${handle}.${suffix}@${captureDomain}`. Getting the
publicly-desired `pmm.zone` (no `inbound.` prefix) to actually receive mail is
a **Postmark Inbound Stream + DNS decision outside this code change** — call
it out as a deployment follow-up, do not silently change what domain Postmark
is actually configured to deliver to, and do not mark that part done in any
docs/release notes update unless it's been verified live the same way Phase 3/4
were.

### 3. Handle lifecycle replaces the token lifecycle

Add a `handle` to identity instead of a secret hash:

- Format: lowercase, `3`–`32` characters, `^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$`
  (no leading/trailing/double hyphen requirement beyond what the regex
  enforces), ASCII only.
- Reserved handles are rejected outright: `admin`, `support`, `hi`, `postmaster`,
  `security`, `help`, `billing`, `root`, `api`, `www`, `noreply`, `mail`,
  `abuse`, `webmaster`, `info`. Keep this list in one shared place, not
  duplicated between the database function and any client-side check.
- Global uniqueness among **active** handles only (mirrors the existing
  `ei_verified_addresses_active_idx` partial-unique pattern) — a retired handle
  can be reissued to someone else.
- Auto-assign a first handle at signup, derived from the new user's account
  email local part, lowercased and slugified to the allowed character set,
  truncated to 32 characters, with a deterministic `-2`, `-3`, ... suffix loop
  on collision, bounded (e.g. give up after a bounded number of attempts and
  fall back to appending a short random suffix) so signup can never fail
  because of this trigger.
- A signed-in user may change their handle from Settings, subject to the same
  format/reserved/uniqueness checks, applied through a `security definer`
  RPC — never trust a raw client-supplied handle in an `insert`/`update`
  without going through that function.
- Changing the handle immediately retires the old one (old address stops
  working right away — no silent grace period to build/maintain). State that
  plainly in the confirmation UI before the user commits to the change.
- This repo is pre-production for Email Intake (per
  [docs/email-intake.md](../docs/email-intake.md): "Production starts empty").
  It is acceptable to replace `ei_inbound_tokens` and `create_ei_inbound_token()`
  outright rather than maintaining a parallel legacy path — confirm there is
  still no real captured production data before doing this, the same way prior
  migrations in this module have been additive/breaking based on that fact.

### 4. Settings copy is written for a marketer or sales manager, not an engineer

Replace the two technical panels with plain, guiding, benefit-first language.
Use this copy (adjust only for correctness, not tone):

**Capture address panel**
- Section title: `Your personal inbox for content`
- Section description: `Give this address to yourself or teammates. Anything forwarded here becomes searchable, traceable evidence — nothing is shared outside your account.`
- Primary content: the full address shown large and easy to copy, e.g. `dimitriy.hi@pmm.zone`, with a **Copy address** button.
- Helper line under the address: `Forward or CC this address on any email you want preserved. Add a note above the forwarded message and it's kept separate from the original — so you always know what's the source and what's your commentary.`
- Change-address control: a small `Change address` action revealing a text input (`Choose a new address`) with inline validation messages in plain language, e.g. `That address is already taken — try another.` / `Use lowercase letters, numbers, and dashes only.` A confirmation step must say `Your old address will stop working immediately` before submitting.

**Boundary/privacy panel**
- Section title: `Who can see what you send here`
- Section description: `A quick summary of what's private and what isn't.`
- Content, as plain bullet-style statements (not badges reading like config keys):
  - `Only people you explicitly verify below can forward mail that gets kept — anyone else's mail is silently ignored, never processed.`
  - `Everything you send is visible only to your own account. No other PMM OS user, and no one outside your organization, can read it.`
  - `Attachments are scanned for file type before they're stored — common documents and images are accepted; executable or script-bearing files are rejected automatically.`
- Keep a single small `Badge tone="positive"` reading `Private to your account` if a status indicator is still wanted, but do not use "Supabase Auth" or "Row-Level Security" as user-facing copy anywhere on this page.

Do not touch the wording of `/email-intake/release-notes`, which is
intentionally more technical for a different audience — this copy change is
scoped to `/email-intake/settings` only.

### 5. Fix the overlap bug by restructuring the markup, not by patching the CSS in place

The root cause is an inline `<code>` carrying block-style padding/background
inside flowing paragraph text. Fix it structurally:

- Never place a styled address/token inside a `<p>` alongside other sentence
  text. Give it its own block element, e.g. an `email-address-chip` `<div>`
  containing the `<code>` (or plain text) and the copy button, as a sibling of
  descriptive `<p>` elements — not nested inside one.
- Update `.email-setting-state code` so it no longer assumes it's the sole
  content of its line: either scope the existing width/padding/background
  rules to the new `.email-address-chip` wrapper (block-level, its own flex
  row) and leave bare `code` elements used elsewhere in Settings unstyled/inline,
  or explicitly set `display: inline-block` at minimum if a wrapper element is
  not introduced. Prefer the wrapper — it also gives you a place to put the
  **Copy address** button without further overlap risk.
- This fix applies to both the persisted-address panel and the
  just-issued/just-changed address panel in
  `email-intake-settings-actions.tsx` — check the rendered result in a browser
  at at least one narrow viewport (the existing `620px` media query already
  reflows this section) after the change, not just in code review.

### 6. Attachments: allowlist by sniffed bytes, not by declared type or a blocklist

Add an explicit allowlist enforced against `detectContentType`'s **sniffed**
result, applied before an attachment is persisted:

- Allowed: `application/pdf`, `image/png`, `image/jpeg`, `image/gif`,
  `image/webp`, and plain UTF-8 text (`.txt`/`.csv`-style content — detect via a
  bounded UTF-8-validity + printable-character-ratio heuristic, not by trusting
  the filename extension).
- Everything else — including the existing `application/zip` sniff result,
  anything that stays `application/octet-stream`, and any of the common
  dangerous signatures (`MZ` executables, ELF binaries, a leading `#!`
  shebang, `.jar`/`.msi`/`.scr`/`.apk`/`.dmg` style content) — is **rejected**.
  Use the allowlist as the actual control; do not try to enumerate every
  dangerous format via a blocklist, and do not special-case any of the
  signature bytes above beyond what's needed for a clear rejection reason.
- Explicitly **out of scope** for this prompt: Office/OOXML formats
  (`.docx`/`.xlsx`/`.pptx`) are ZIP-based and would need their own
  macro/embedded-object inspection to accept safely — do not add a
  `application/zip` special case that "detects" OOXML by extension or a loose
  signature match. Leave a short comment noting this is a deliberate gap, and
  do not claim Office-document support anywhere in copy or docs.
- Also explicitly out of scope: byte-level malware/antivirus scanning (e.g. a
  ClamAV or third-party scanning integration). This prompt's control is file
  *type* allowlisting, not content-borne exploit detection within an allowed
  type (e.g. a booby-trapped PDF). Note this as a follow-up if it comes up in
  review, don't attempt to build it here.
- A rejected attachment must **not** fail the whole ingestion. The email and
  its other attachments still process normally; only the disallowed
  attachment is skipped. Record what was skipped and why in a new
  `ei_blocked_attachments` table (`id`, `email_id`, `user_id`, `filename`,
  `declared_content_type`, `detected_content_type`, `byte_size`, `reason`,
  `created_at`), RLS-scoped exactly like `ei_attachments` (owner-only select
  through the parent email's `user_id`, no client write policies). Do not
  store the attachment's bytes for a rejected file — only its metadata, for
  audit/traceability.
- This table is written to, but — consistent with the existing documented
  boundary — is **not** surfaced in any UI yet, since the D1-backed Detail page
  does not read Supabase records. Do not add a fake "blocked attachment" badge
  to a page that can't actually query this table's data for the email being
  viewed.

## Required implementation scope

### A. Migration

Add one migration that:

1. Creates `ei_capture_handles` (`id`, `user_id`, `handle` with the format
   check above, `status` in `active`/`rotated`/`disabled`, `created_at`,
   `rotated_at`, `disabled_at`), a partial unique index on `lower(handle)`
   where `status = 'active'`, an index on `(user_id, status)`, RLS enabled with
   owner-only select/update policies.
2. Drops `ei_inbound_tokens` and `create_ei_inbound_token()` (confirmed safe
   per the pre-production note above) or clearly documents why they were kept
   if that assumption turns out to be wrong when you check the live project.
3. Adds a `security definer` function (e.g. `public.set_ei_capture_handle(desired_handle text)`)
   that validates format, rejects the reserved list, checks active-uniqueness,
   retires the caller's current active row, inserts the new active row, and
   returns the new row. Set an explicit `search_path`, revoke from
   `public`/`anon`, grant `execute` only to `authenticated`.
4. Extends `handle_new_ei_user()` (or adds a second trigger function) to
   auto-assign the first handle on signup per the deterministic-slug-with-
   collision-suffix rule above.
5. Adds `ei_blocked_attachments` with the columns above, RLS enabled,
   owner-only select through the parent email, no client write policies.

### B. Shared attachment policy

Update [supabase/functions/_shared/mime-parser.ts](../supabase/functions/_shared/mime-parser.ts):

- Add an exported allowlist constant and a pure `isAllowedAttachmentType(detectedContentType, bytes)`
  (or similar) helper so it's unit-testable without a live Edge Function.
- Add a lightweight UTF-8/plain-text sniff for the text allowance, bounded to
  a reasonable byte sample (do not decode the entire 25 MiB in the check).
  Add a new `MimeFailureCode`-style rejection value (e.g. mark the attachment
  rejected rather than throwing — throwing would fail the whole message; this
  needs to be a per-attachment skip, not a `MimeProcessingError`).
- Return rejected attachments alongside accepted ones from `parseMimeMessage`
  (e.g. a new `rejectedAttachments: { filename, declaredContentType, detectedContentType, byteSize, reason }[]`
  field) so the caller can persist them to `ei_blocked_attachments` without
  re-deriving anything.

Update whichever processor currently persists `ei_attachments` from
`ParsedMimeMessage` (check `email-intake-processor/index.ts` for the exact
call site before editing) to also insert the new `rejectedAttachments` into
`ei_blocked_attachments`, and to skip persisting their bytes to the
`attachments` Storage bucket entirely.

### C. `postmark-inbound` address resolution

Update [supabase/functions/postmark-inbound/index.ts](../supabase/functions/postmark-inbound/index.ts):

- Replace `extractInboundToken`'s hex-token assumption with handle parsing:
  read the recipient local part, expect `{handle}.{suffix}` (case-insensitive,
  compare lowercased; use `POSTMARK_CAPTURE_SUFFIX`, defaulting to `"hi"`, read
  from `Deno.env`), and fall back to treating the whole local part as the
  handle if the suffix isn't present (keep this permissive fallback so manual
  testing against a bare `{handle}@...` recipient still works).
- Replace the `sha256Hex` + `token_hash` lookup with a direct
  `lower(handle) = $1` lookup against `ei_capture_handles` where
  `status = 'active'`.
- Keep the rest of the function (idempotency, verified-sender quarantine,
  Storage preservation, job enqueue) exactly as-is — this change only affects
  how the recipient resolves to a `user_id`.

### D. API routes and Settings UI

- Replace `app/api/v1/email-intake/settings/token/route.ts` with a route
  backed by `set_ei_capture_handle`, accepting an optional desired handle in
  the request body (used for the "change address" flow) and omitting it (or
  passing `null`) for a plain "get a new random-ish suggestion" action if the
  UI offers one. Return the same friendly error text as the RPC's rejection
  reasons (invalid format / reserved / taken), not a generic 500, whenever the
  RPC raises one of those specific conditions.
- Update `app/email-intake/settings/page.tsx` to read `ei_capture_handles`
  instead of `ei_inbound_tokens`, compute the full address using
  `POSTMARK_CAPTURE_DOMAIN`/`POSTMARK_CAPTURE_SUFFIX`, and render the two
  rewritten panels from decision 4 above.
- Update `components/email-intake-settings-actions.tsx`: rename/rework
  `GenerateInboundTokenButton` into a component that both shows the current
  address and supports "Change address" (validated input) — implement the
  structural markup fix from decision 5 in this component and in the
  server-rendered current-address panel, sharing one `.email-address-chip`
  pattern between them.
- Update `app/globals.css` accordingly (new `.email-address-chip` rule,
  corrected `.email-setting-state code` scope) and re-check the `620px` media
  query still reflows sensibly.

### E. Tests

- Unit-test the new handle format validation, reserved-word rejection, and
  attachment allowlist helper in the existing test style (see
  `tests/email-intake-mime.test.ts` for the current attachment-related test
  conventions).
- Extend or add a focused test for `postmark-inbound`'s address parsing
  (`{handle}.hi@domain`, bare `{handle}@domain`, unknown handle → quarantined
  the same way an unknown token is today).
- Add/extend a live verification script step (see
  `scripts/verify-email-intake-phase-3.mjs` / `-phase-4.mjs` for the existing
  pattern) that exercises: signup auto-assigns a handle, changing a handle
  retires the old one and the old address then quarantines as unknown,
  sending a disallowed attachment type is skipped and recorded in
  `ei_blocked_attachments` without failing the rest of the email.

### F. Docs

- Update [docs/email-intake.md](../docs/email-intake.md)'s repository tree and
  schema sections once the migration/table names are final — do not describe
  the domain change as done unless the Postmark Inbound Stream/DNS follow-up
  has actually been verified live, per decision 2.
- Do not add a new dated release-notes entry claiming this is deployed until
  it has actually been migrated and verified against the linked Supabase
  project, following the same "what changed / why / goal and value /
  verification and boundary" structure already used for Phase 4.

## Verification before calling this done

- All existing Email Intake tests continue to pass, plus the new/updated ones
  from section E.
- `npx eslint` and the TypeScript build are clean for every changed file.
- Confirm live, against the linked non-production Supabase project: a fresh
  signup gets a working auto-assigned address; changing the handle retires the
  old address (a test send to the old address is quarantined, not processed);
  a PDF/PNG attachment is accepted and an executable/script-like attachment is
  rejected and recorded in `ei_blocked_attachments` without blocking the rest
  of the email.
- Load `/email-intake/settings` in a browser at both a normal and a narrow
  (~600px) viewport and visually confirm the address panel no longer overlaps
  under any state (persisted address, just-changed address, validation error).
- Re-read the copy in decision 4 out loud — if it still reads like an
  engineering label, revise it before shipping.
