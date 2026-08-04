# Postmark inbound deployment report — 2026-08-04

## Follow-up resolution and functioning demo

The processor persistence defect described below is fixed and deployed. The
root cause was the mismatch between optional parser fields and the
`ei_field_candidates.candidate_value_json NOT NULL` constraint: PostgREST
coerced an absent JSON value to SQL `NULL` during the six-row candidate bulk
insert.

The follow-up changed only the parser candidate boundary:

- migration `20260804205000_allow_missing_email_field_candidates.sql` makes
  `candidate_value_json` nullable so an evaluated-but-absent parser field has
  an honest database representation;
- `email-intake-processor` now writes every candidate value explicitly,
  including `null`;
- `email-intake-processor` was deployed alone from version `8` through an
  insufficient version `9` attempt to the accepted version `10`, with
  `verify_jwt=false` unchanged;
- `postmark-inbound` remains version `9`; all other function versions remain
  unchanged.

Local acceptance passed with 158 tests, full lint, TypeScript, script syntax,
and the production build. The expanded controlled live matrix added a
forward with a missing original sent date. It completed as `processed`, kept
all six candidate rows, stored `original_sent_at` as null and unselected, and
passed alongside every prior allowlist, verification, quarantine, ownership,
unknown-handle, and attachment-policy case. Final cleanup was asserted at zero
generated ingestions, generated addresses, and temporary handles.

The preserved real Gmail ingestion was then requeued by its exact failed job
ID and completed on parse attempt 2:

- Postmark message ID: `87dd898a-9922-4165-8369-d6302729bfdb`
- ingestion ID: `55aa6937-9009-417f-99f3-35f93707e088`
- parse job ID: `49aca308-57b4-4ae6-93ca-81473303fbd1`
- email ID: `510fa636-b608-4bf6-a7af-ded5ef53e2ca`
- ingestion/email status: `processed` / `processed`
- parser candidates: 6; `original_sent_at` is the single absent value
- normalized participants: 3
- preview job: `completed`
- artifacts: sanitized HTML (12,781 bytes) and checksum-verified PNG
  (238,352 bytes, exactly 1200 × 1600)

This demonstrates the functioning Postmark → preserved source → parse →
normalize → preview pipeline with a real forwarded message. A later real
forward from `dmitriy@ctrlprint.se` was also preserved, parsed, previewed, and
linked as an exact duplicate of the Wistia source.

The local authenticated application now reads the same owner-scoped Supabase
ledger for Inbox, Search, Review, Detail, source download, corrections, and
navigation counts. Browser acceptance at `http://localhost:3002` shows 9
preserved emails and 7 records needing review. Four recent Gmail forwards are
in Review; duplicate-filtered Search returns the CtrlPrint forward; Detail
shows `Forwarded by yasinsky.dv@gmail.com` and `Forwarded by
dmitriy@ctrlprint.se` on the respective real records. The owner-scoped
correction RPC migration is applied. No DNS, inbound domain, Sites publish, or
feature flag changed.

## Initial deployment outcome

Partial success. Postmark configuration, the isolated `postmark-inbound`
deployment, the complete sender-policy matrix, and controlled attachment
processing all passed. Full acceptance is blocked by an existing
`email-intake-processor` persistence defect exposed by the real Gmail message,
and by the lack of an authenticated `dmitriy@ctrlprint.se` mailbox for the
second real-sender scenario.

No Sites application, processor function, migration, DNS record, feature flag,
or D1/Supabase Inbox cutover was deployed or changed.

## Target and deployed artifact

- Git branch: `hotfix-inbound-emails`
- Hotfix commit reviewed: `111f0a88a9b1aec5d43fe7b0b76b8e1da4ca3993`
- Supabase project: `pmm-email-intel` (`juthcbvtxstrjhpziiru`, `eu-central-1`)
- Project status at deployment: `ACTIVE_HEALTHY`
- Edge Function: `postmark-inbound`
- Version: `8` → `9`
- Status: `ACTIVE`
- JWT verification: disabled, as required for Postmark delivery
- Unrelated Edge Function versions: unchanged
  - `email-intake-recovery`: `6`
  - `email-intake-processor`: `8`
  - `email-intake-preview-processor`: `1`
- Required secret names remained configured: `SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, and `POSTMARK_WEBHOOK_SECRET`

## Validation gates

- Focused capture-address/allowlist tests: 5 passed
- Changed-file lint: passed
- TypeScript (`tsc --noEmit`): passed
- Production build: passed
- Deployment regression script syntax and lint: passed
- Repository was clean before deployment
- Deployed inbound logging was reviewed: log statements contain identifiers,
  statuses, failure codes, and attachment counts only; they do not log the
  webhook secret, `RawEmail`, `TextBody`, `HtmlBody`, or message bodies

## Postmark configuration

Redacted pre-change snapshot:

- Inbound webhook configured: no
- Raw email enabled: no
- Inbound domain: `inbound.pmm.zone`
- Generated inbound address:
  `0e2bf80acc1624d1a7731990763d66a0@inbound.postmarkapp.com`
- Activity counts: processed `0`, queued `0`, failed `1`, blocked `0`,
  scheduled `59`

Verified post-change snapshot:

- Inbound webhook configured: yes; target matched the expected Supabase
  function without printing or recording its secret-bearing URL
- Raw email enabled: yes
- Inbound domain: `inbound.pmm.zone` (unchanged)
- Generated inbound address: unchanged
- Unrelated Postmark server fields changed: none
- Final activity counts: processed `3`, queued `0`, failed `1`, blocked `0`,
  scheduled `59`

## Real Gmail scenario

- Sender: `yasinsky.dv@gmail.com`
- Recipient: `ctrlprint.hi@inbound.pmm.zone`
- Subject: `[EI DEPLOY QA] gmail sender 2 — 2026-08-04T20:21:38Z`
- Postmark message ID: `87dd898a-9922-4165-8369-d6302729bfdb`
- Postmark received at: `2026-08-04T20:24:35Z`
- Postmark status: `Processed`
- Edge invocation metadata at `2026-08-04T20:24:53.399Z`: HTTP `200`
- Supabase ingestion ID: `55aa6937-9009-417f-99f3-35f93707e088`
- Correct account/user ID: `fe381983-9aaf-409e-ac46-a8cdfe9772d8`
- Normalized forwarder: `yasinsky.dv@gmail.com`
- Quarantine reason: null
- Raw MIME and Postmark payload artifact paths: present
- Source checksum: present (SHA-256)
- Source size: `79,508` bytes
- Exactly one parse job: yes
- Parse job ID: `49aca308-57b4-4ae6-93ca-81473303fbd1`
- Linked email ID: `510fa636-b608-4bf6-a7af-ded5ef53e2ca`
- Final result: failed at processor persistence

The browser upload boundary did not permit adding the generated text and ZIP
files to the real Gmail forward. Attachment behavior was therefore exercised
in the controlled MIME scenario below.

The `dmitriy@ctrlprint.se` real-mailbox scenario was not performed. The
available Gmail connector was authenticated as `team@ctrlprint.com`; Chrome
had `yasinsky.dv@gmail.com` and one unrelated Google account, with no
`dmitriy@ctrlprint.se` account or send-as alias.

## Controlled deployment regression

`scripts/verify-postmark-inbound-hotfix.mjs` invoked the deployed webhook with
unique Postmark IDs, verified the database/storage results, and removed only
the records, objects, addresses, and temporary user it created. Cleanup was
verified: zero generated ingestions and zero temporary users remained.

| Case | Message ID | Result |
| --- | --- | --- |
| Enabled pending `yasinsky.dv@gmail.com` on allowlist | `ei-hotfix-allowlisted-gmail-0787a519-7b91-4a59-8670-703f720f16df` | processed; exactly one completed parse job |
| Enabled pending `dmitriy@ctrlprint.se` on allowlist | `ei-hotfix-allowlisted-ctrlprint-13e04580-1ede-441b-97c7-2f6720b6ee81` | processed; exactly one completed parse job |
| Enabled verified sender | `ei-hotfix-verified-68259f3a-2652-4290-9b44-b368152cd7a5` | processed; exactly one completed parse job |
| Enabled pending sender not on allowlist | `ei-hotfix-pending-not-allowlisted-bf1a1a24-efb7-486d-bf42-9a77bcdd9e49` | quarantined; `UNVERIFIED_FORWARDER`; no job or email |
| Disabled allowlisted sender | `ei-hotfix-disabled-allowlisted-b1e28d80-52da-4d74-99ab-4eefa6320bdd` | quarantined; `UNVERIFIED_FORWARDER`; no job or email |
| Allowlisted sender owned by another account | `ei-hotfix-allowlisted-other-account-2a9367ca-c5d3-44c8-8ab6-95797e57d369` | quarantined; `UNVERIFIED_FORWARDER`; no job or email |
| Unknown capture handle | `ei-hotfix-unknown-handle-845c28cd-c5e5-454b-ad9d-fc9eff40c9ca` | rejected; no ingestion |

Recipient parsing for `ctrlprint.hi@inbound.pmm.zone` resolved to the expected
`ctrlprint` account (`fe381983-9aaf-409e-ac46-a8cdfe9772d8`).

Controlled attachment results:

- `accepted.txt`: stored as `text/plain`, 37 bytes, with storage metadata and
  SHA-256 checksum
  `0e0732ae8ee7eb8967383336ff966311795d40609c4ec7d606c19b7c5b89a06b`
- `rejected.zip`: metadata-only blocked record, detected as `application/zip`,
  8 bytes, reason `ATTACHMENT_TYPE_NOT_ALLOWED`
- The rejected attachment did not fail the email; the surrounding message and
  accepted attachment completed processing.

## Initial failing boundary and follow-ups (resolved above)

The real Gmail message passed DNS/Postmark receipt, webhook delivery,
source-first ingestion, job dispatch, MIME parsing, and normalized email-row
creation. It failed while inserting parser candidates:

- Safe processor message: `Fresh parser candidates could not be persisted.`
- PostgreSQL SQLSTATE: `23502`
- Column: `ei_field_candidates.candidate_value_json`
- Cause: a missing parsed field was written as SQL `NULL` even though the
  column is `NOT NULL`; controlled messages with all candidate fields present
  complete successfully.
