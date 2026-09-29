# Personas v1

Personas turns the supplied prototype, now stored locally in `gitignore/Personas/`, into a durable PMM OS module. The baseline comprises five persona profiles, 24 knowledge blocks, nine purchase stages and 54 preserved markdown source documents (three persona documents, 49 CVs and two job descriptions). The prototype remains untouched.

## Product workflow

- Open **Personas** from the PMM OS hub. Search profile knowledge and ICP context; filter for hypotheses or review work.
- Open a persona to read knowledge, confidence, supporting excerpts, ICP context, stakeholders, stage contributions and update history.
- Add an evidence note or open a source-library document and choose a persona. Propose a new insight or a replacement for an existing block. Observation, interpretation and conflicting evidence are distinct review labels.
- Review the before/after and source, then accept or reject. Pending claims never replace knowledge. Rejected proposals remain in the history.
- **Customer Journey** shows the nine-stage buying-committee matrix plus the shared knowledge. The stage mappings are explicitly inherited hypotheses and unmapped stages remain visible.
- **Market Signals → Persona lens** reads the same knowledge. Evidence detail offers **Update a persona**; selecting a buyer attaches that preserved evidence to a proposal. Exact excerpts from library and Market Signals sources are checked against stored content on the server.

The two inferred personas remain labelled hypotheses. Imported claims marked `needs_review` and sources labelled `needs-source` are excluded from the shared layer. Source-backed baseline claims remain labelled baseline, not newly verified. Original evidence scores were omitted because they were not calibrated measures. Head of Accounting retains its inherited conflicting purchase-authority review item.

## Storage and consistency

The module uses the existing private-workspace D1 binding, not browser storage or a new Supabase tenant. The existing Worker Access boundary covers pages and APIs. Changes accept JSON only, enforce request-size limits, reject cross-site browser writes, and validate required fields and HTTP(S) URLs.

`persona_profiles` stores a versioned profile aggregate, including blocks, proposals, provenance and decisions. One conditional SQL update commits the aggregate only if its revision is still current. This preserves audit history atomically and prevents lost updates. Accepting a replacement additionally checks the current block against the proposal's original text; stale proposals must be rejected and recreated. Aggregate size is bounded at 750 KB and history is never truncated silently.

`persona_sources` stores the full markdown conversions from the prototype. Source documents are immutable through this module. User notes and linked Market Signals citations are retained within the profile's proposal history and accepted block references.

Migrations:

1. `drizzle/0018_personas.sql`: additive schema, generated with the installed Drizzle tool against the new table definitions, made repeatable for the existing local setup flow. No existing tables change.
2. `drizzle/0019_persona_baseline.sql`: deterministic `INSERT OR IGNORE` import. Re-running it preserves user edits. Regenerate from the supplied prototype with `node scripts/import-persona-prototype.mjs`; this manual step requires the local, ignored `gitignore/Personas/` directory. Normal builds and deployments use the committed SQL and do not require the prototype.

The existing Drizzle journal does not include the project's handwritten migrations after 0005. The isolated schema generation for 0018 avoids accidentally regenerating unrelated production tables. Both new SQL files participate in the existing local setup, migration-ledger check and deployment packaging flow.

## Shared contract

- `GET /api/v1/personas`: full profiles including review history, under the existing workspace access boundary.
- `GET /api/v1/personas?view=shared`: `personas.v1` projection with stable IDs, revision, timestamps, eligible knowledge and source references, unresolved counts, and journey mappings labelled `prototype_mapping` / `requiresValidation: true`.
- `POST /api/v1/personas`: create a hypothesis profile with title, role group, summary, comma-separated roles and ICP segment.
- `GET /api/v1/personas/:id`: one full profile.
- `POST /api/v1/personas/:id`: submit a proposal, or decide a proposal with `proposalId`, `decision`, and current `revision`. Returns 409 on stale writes or decisions.

Both connected views use the same `sharedKnowledge` projection as the API. No copied persona dataset, generated market relevance score or AI inference is introduced. No external AI service receives source material.

## Scope of this first version

New evidence can be captured as sourced text, a library excerpt or a Market Signals evidence excerpt. PDF upload/conversion, automatic claim extraction, Drive synchronization, automatic signal-to-persona matching, per-user decision attribution, editable journey mappings and a full touchpoint journey editor are follow-on work. Profile summaries, ICP metadata and the primary challenge/value summaries remain explicitly baseline context; reviewed changes are captured in knowledge blocks. The new-persona form does not invent missing evidence or journey roles.

Source-library content includes the supplied CV conversions and remains inside the existing private workspace boundary. The nested prototype repository is a reference input; the imported migrations make the running module independent of it. Local asset routing runs the application first for `/personas` and its children, giving the module's routes priority over static assets.

The root `.gitignore` excludes the entire `gitignore/` directory, including the local `gitignore/Personas/` prototype. Tracking the prototype as a Git submodule without a `.gitmodules` URL causes Cloudflare's repository checkout to fail before the build starts.

## Verification

`tests/personas.test.ts` executes the actual repository SQL against SQLite. It covers import integrity, full source preservation, repeat-import idempotency after edits, create/persist/reload, pending/accepted/rejected projection behavior, source retention, stale writes, stale conflicting decisions, invalid inputs and the HTTP write boundary. Local runtime smoke checks exercise the routes and create/propose/accept flow on local D1.

Verified 24 September 2026: all 346 repository tests passed, including eight Personas tests; strict TypeScript, targeted ESLint, and the production build passed. Local HTTP checks passed for the hub, persona library/detail, source library/detail, Customer Journey, Market Signals persona lens, source attachment, invalid source excerpts, stale decisions, and a persisted create → propose → accept flow surfaced in both connected views. The synthetic local verification record was removed. This entry does not claim browser visual verification or a deployment.
