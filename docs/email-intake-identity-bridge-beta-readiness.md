# Email Intake identity bridge — deferred beta-readiness gate

Decision recorded 30 August 2026.

**Historical decision, superseded in current source (26 October):** `getSupabaseSession()` now requires the Cloudflare Access-to-Supabase mapped-owner bridge and returns explicit disabled/unenrolled/unavailable states; the app has no Supabase sign-in/cookie fallback. The old "must remain false" direction below applies to the August decision only, not current runtime configuration. Current contract: [Email Intake](email-intake.md#files-pipeline-and-single-sign-in-current). This update does not verify signing/mapping deployment, gate acceptance or a multi-user rollout; retained acceptance checks still require environment-specific evidence.

## Operating mode at the decision date

Email Intake remains a single-user workspace. Cloudflare Access continues to
verify the interactive user at the application boundary, but Email Intake
continues to use its existing Supabase Auth cookie session for database and
Storage access. Server components and route handlers call
`supabase.auth.getUser()`, and owner authorization remains enforced by existing
RLS policies based on `auth.uid()`.

`EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED` must remain `false` in normal Worker
configuration. There is no bridge rollout, version override, or removal of the
module Supabase sign-in in this mode.

## Preserved beta-readiness work

The Cloudflare Access verification path, identity-bridge implementation,
externally controlled P-256 signing integration, immutable Access-subject to
Supabase-owner mapping migration, reviewed one-time mapping, enrollment
diagnostic, and focused tests remain in the repository. They are dormant
readiness artifacts, not the active Email Intake session path.

Keeping these artifacts avoids rebuilding the security contract later while
preventing an unfinished auth cutover from blocking single-user Evidence UX
work. The dormant bridge must not be used as justification to bypass RLS with
a service-role client or to match users by email alone.

## Required gate before onboarding a second user

Complete all of the following before inviting or creating a second interactive
Email Intake user:

1. Re-audit the Cloudflare Access issuer, audience, JWKS validation, interactive
   user requirement, and service-principal rejection against the intended
   environment.
2. Review an immutable, one-to-one subject mapping for every enrolled user.
   Reject missing, duplicate, ambiguous, or email-only matches.
3. Verify the externally controlled P-256 signing key is active in Supabase and
   that the Worker Version contains the expected publishable key and bridge
   secrets without exposing their values.
4. Upload a controlled Worker Version with no production traffic and enable the
   bridge only for that isolated test version.
5. Run positive interactive-user tests plus anonymous, expired assertion,
   service-principal, wrong-user, and cross-tenant RLS tests. Confirm generated
   tokens authorize only the mapped `auth.uid()` owner.
6. Obtain explicit rollout approval, define rollback to the existing Supabase
   session, and only then move production traffic or remove module-specific
   session UX.

The second user must not be onboarded until this gate passes. If any check is
unresolved, keep the bridge disabled and continue using the existing
single-user Supabase session path.

## Removal boundary

Temporary diagnostic or smoke-test surfaces must be removed once the beta gate
has been accepted or abandoned. The core verification, mapping migration, and
negative security tests should remain as long as the bridge is a planned
beta-readiness path.
