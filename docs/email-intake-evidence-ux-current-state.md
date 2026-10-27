# Email Intake evidence UX: current state before implementation

Recorded 30 August 2026 before Milestone 0 implementation.

**Historical snapshot, not current runtime guidance.** Current source uses Dataset Files, Settings and the Access-to-Supabase bridge, not the cookie-session/email-inbox UI below. See [current Email Intake](email-intake.md#files-pipeline-and-single-sign-in-current) and the [A01-A14 summary](ui-ux-implementation-summary-2026-10-26.md). Original observations and gate decisions are retained without implying present deployment acceptance.

## Decision update: single-user mode

The identity work described below is no longer an active Milestone 0 cutover.
Email Intake will keep its module Supabase Auth session and `auth.uid()` RLS
ownership path while the product remains single-user. Cloudflare Access
verification stays in place at the application boundary, the implemented
identity bridge and reviewed mapping remain intact, and
`EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED` remains `false`.

The bridge is deferred beta-readiness work that must be activated and accepted
before a second interactive Email Intake user is onboarded. See
[the deferred identity-bridge gate](email-intake-identity-bridge-beta-readiness.md).

## Checkout

- Branch: `feature/email-intake-evidence-ux`
- Starting commit: `9640652dbc13e4daccf347f2263fb0b6e9d0db74`
  (`Error 1101 Ray ID: a32279f4cd6e323b FIXED`, committed 28 August 2026)
- Starting worktree: the approved implementation plan and execution prompt were
  untracked. No pre-existing tracked modifications were present.
- Deployment state was not inspected or changed. Source and migrations are the
  authority for this milestone.

## Identity and authorization boundary

`app.pmm.zone` is configured as the Worker custom domain, and the product is
protected by OTP at that level. The deployed Worker now has `TEAM_DOMAIN` and
`POLICY_AUD` bindings; their environment-specific values intentionally remain
outside the repository. Cloudflare Access provides the identity assertion in
`Cf-Access-Jwt-Assertion`; the origin now validates its RS256 signature,
issuer, audience, required identity claims, and expiry against the Access JWKS
before the app handler runs. A shared `requireAppUser()` guard performs the
same validation for server components and route handlers that need the typed
Access identity. The Worker boundary also recognizes a correctly signed Access
service principal so authenticated automation is not confused with a user;
`requireAppUser()` rejects service tokens because they do not carry a verified
user email. See
[Cloudflare's JWT validation requirements](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
and [Access one-time PIN behavior](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).

The app currently exposes a separate ChatGPT-host identity helper in
`app/chatgpt-auth.ts`, based on `oai-authenticated-user-*` headers. That helper
is unrelated to Email Intake and does not establish a Cloudflare Access or
Supabase identity.

Email Intake currently uses a module-specific Supabase Auth session:

- `/email-intake/sign-in` calls `supabase.auth.signInWithOtp()`;
- `/auth/callback` exchanges the Supabase authorization code;
- `middleware.ts` refreshes the Supabase session only for Email Intake settings
  and the auth callback;
- pages, route handlers, services, and repositories call
  `supabase.auth.getUser()`; and
- the resulting Supabase user ID is the owner key used by RLS.

Supabase's documented first-class third-party Auth integrations currently list
Clerk, Firebase Auth, Auth0, AWS Cognito, and WorkOS, not Cloudflare Access.
Third-party tokens also require compatible asymmetric signing, discovery, and
`kid` behavior. See
[Supabase third-party authentication](https://supabase.com/docs/guides/auth/third-party/overview).

### Historical auth-cutover status: superseded by the single-user decision

At the time this note was first recorded, the canonical app OTP subject and
signed email could be validated at the Worker/app boundary but could not yet
be mapped to an existing Supabase owner from the checkout. That historical
blocker led to the safe constraint that Milestone 0 must not remove the
Supabase session, trust an unverified email or request header, pass an Access
JWT directly to Supabase without a supported contract, or use a service-role
client for ordinary owner-scoped operations.

The later bridge work supplied the required operator-approved identity
contract with:

1. a supported Supabase JWT integration or a server-side token exchange that
   produces a short-lived RLS-compatible user token; and
2. an immutable, reviewed, one-to-one mapping from app subject to existing
   Supabase owner ID. Email alone must not merge accounts or resolve ambiguity.

The secure bridge inputs were subsequently implemented and reviewed, but the
cutover is intentionally deferred rather than rolled out. The module-specific
Supabase login remains the active owner session, and Evidence UX work may
continue without depending on the dormant bridge. Forwarding-sender
verification remains a separate control regardless of the eventual session
bridge.

## Current persistence surface

The migration sequence currently defines these owner-scoped Email Intake
surfaces:

- core identity and source ledger: `ei_profiles`, verified sender addresses,
  inbound tokens, ingestions, normalized emails, participants, annotations,
  field candidates, corrections, processing jobs, collections, and collection
  membership;
- email verification records and capture handles;
- attachment metadata and private preserved attachment objects;
- safe-preview generations/artifacts and raw-email-preview records;
- lifecycle messages, body comments, chat messages, and append-only analyses;
- competitive-intelligence evidence objects, graph nodes/edges, and semantic
  segments;
- sender patterns plus archive/delete lifecycle fields; and
- blocked-attachment metadata and review/security policy additions.

The visible migration order runs from `20260804082453_ei_core_schema.sql`
through `20260807091500_email_intake_chat_pattern_suggestions.sql`. This is a
source-level inventory, not a claim that every migration is applied to a
hosted database. The new evidence workflow must preserve existing analysis,
evidence, graph, and semantic IDs through a later compatibility adapter or
explicit migration.

## Confidential provider approval

Email Intake is registered with the AI Reasoning Router as confidential email
data and requires provider approval for confidential/restricted tasks. The
checked-in example environment defaults both OpenAI and Anthropic confidential
data approval to `false`, with approval references unset. No deployed secret or
approval state was inspected, so hosted provider approval is unknown. New
analysis and research paths must continue to fail closed through the existing
router policy.

## Missing external configuration

- The selected app-identity-to-Supabase token-exchange mechanism.
- A reviewed Access-subject-to-Supabase-owner mapping and collision policy.
- Confirmation of deployed confidential-provider approval references and
  retention/region settings.
- Read-only confirmation of the hosted Supabase migration state, if a later
  milestone is authorized to inspect it.

No production data, secrets, Access policy, Supabase project, or deployment was
changed while producing this note.
