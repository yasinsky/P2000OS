# Personas v1

Personas turns the supplied prototype, now stored locally in `gitignore/Personas/`, into a durable PMM OS module. The baseline comprises five persona profiles, 24 knowledge blocks, nine purchase stages and 54 preserved markdown source documents (three persona documents, 49 CVs and two job descriptions). The prototype remains untouched.

## Product workflow

- Open **Dataset -> Personas**; the full library and details remain on `/personas`. Search knowledge/ICP context and filter separately for hypotheses, **Pending decisions**, **Needs validation**, or archived profiles.
- Open a persona to read knowledge, confidence, supporting excerpts, ICP context, stakeholders, stage contributions and update history.
- Add an evidence note or open a source-library document and choose a persona. Propose a new insight or a replacement for an existing block. Observation, interpretation and conflicting evidence are distinct review labels.
- Review the before/after and source, then accept or reject. Pending claims never replace knowledge. Rejected proposals remain in the history.
- **Customer Journey** shows the nine-stage buying-committee matrix plus the shared knowledge. The stage mappings are explicitly inherited hypotheses and unmapped stages remain visible.
- **Context -> Persona lens** reads the same shared knowledge. Lens copy states its actual effect (deterministic term matching or emphasis, not automatic persona relationships or AI inference). Evidence detail offers **Update a persona**; selecting a buyer attaches that preserved evidence to a proposal. Exact excerpts are checked against stored content on the server.
- Correct title, role group, summary, buying roles and segment on the same saved profile. Revision conflicts preserve the draft; corrections retain research, sources and decisions. Intentional variants may share names: no automatic merge. Confirmed archive removes a profile from active counts/shared consumers and leaves read-only history; revision-safe restore returns it.

The two inferred personas remain labelled hypotheses. Claims marked `needs_review` or lacking a usable source (including `needs-source`) are excluded from shared knowledge and counted under Needs validation. Pending decisions count proposals, not claims needing validation; queue links/counts use the same units across Dataset, library, detail and shared layers. Source-backed baseline claims remain baseline, not newly verified. Original uncalibrated evidence scores were omitted. Head of Accounting retains its inherited conflicting purchase-authority review item.

The nine-stage **buyer committee journey** and eight-stage **content targeting** vocabulary remain distinct. An inspectable crosswalk offers related accepted-Signal filters where meaningful, explicitly leaves non-equivalent stages unmapped, and never rewrites stored classifications or invents buyer relations. Archived or unavailable URL-selected personas are disclosed rather than silently used as a lens.

## Multi-user: members build their own personas

Each workspace has its own personas, drafts and source documents in its own database. Migration 0019 seeds the admin's prototype into every database it is applied to, so members used to see the admin's five personas and 54 documents (49 CVs). A member workspace now starts empty: on its first persona query, `removeInheritedBaseline` (`lib/personas/baseline.ts`) deletes the seeded personas the member never edited (revision 1) and every seeded document no kept persona cites, then records that in `workspace_settings` so it runs once. The admin workspace keeps its baseline.

**Persona wizard** (`/personas/new`, for members and the admin; resumable drafts in `persona_wizard_drafts`, migration 0044):

1. **Frame**: buyer or end user, role and name, role group, ICP segment, optional region and industry. End users carry no buying roles or purchase stages.
2. **Evidence plan**: what to collect, with a minimum and a target per type (CVs 5/12, job descriptions 2/4, public company reports 2/4, interview notes 0/3, existing persona document 0/1).
3. **Upload**: .pdf, .docx, .md, .txt, .pptx, .eml up to 8 MB, a public link, or pasted text. Each document is converted to text and typed (guessed, then corrected by the person). CVs need a consent tick; names, emails, phones, addresses and profile links are removed before a CV is stored (`lib/personas/redact.ts`), its original file is not kept and its title is neutral. Originals of other documents go to the workspace's file storage.
4. **Sample check**: coverage against the plan. Below the minimum the persona is published as a hypothesis.
5. **AI draft**: one router call (`moduleId: personas`, workflow `persona-wizard-draft`, cost cap $0.50, at most 150,000 characters). The screen states what is sent and where. Every claim must quote its document; a claim whose quote is not found in the stored text is discarded server-side.
6. **Review**: the persona shown as a model; accept, edit or reject each claim. An edited claim becomes an interpretation.
7. **Buying committee** (buyers): buying roles, stakeholders and stage contributions, all hypotheses.
8. **Avatar & publish**: a human-face emoji as a visual marker only. Accepted claims become knowledge blocks with their citation; undecided claims become pending proposals in the existing review queue; rejected ones stay in history.

This supersedes two statements below for wizard personas: source material is sent to an AI provider when the person runs the AI draft, and persona claims can be extracted automatically (always as proposals for review). Redaction is heuristic; the consent tick remains the person's responsibility.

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
- `POST /api/v1/personas/:id`: submit/decide a proposal, or use `action: "edit" | "archive" | "restore"` with the current `revision`. Edits include the creation fields. Returns 409 on stale writes or decisions.

Both connected views use the same `sharedKnowledge` projection as the API. No copied persona dataset, generated market relevance score or AI inference is introduced. No external AI service receives source material.

## Scope of this first version

New evidence can be captured as sourced text, a library excerpt or a Market Signals evidence excerpt. Automatic persona claim extraction, Drive synchronization, automatic signal-to-persona matching, per-user decision attribution, editable journey mappings and a full touchpoint journey editor remain follow-on work. Profile creation fields are correctable but are not thereby source-validated research; reviewed claims belong in knowledge blocks. Other imported ICP/challenge/value context retains its baseline meaning. The new-persona form does not invent evidence or journey roles.

Source-library content includes the supplied CV conversions and remains inside the existing private workspace boundary. The nested prototype repository is a reference input; the imported migrations make the running module independent of it. Local asset routing runs the application first for `/personas` and its children, giving the module's routes priority over static assets.

The root `.gitignore` excludes the entire `gitignore/` directory, including the local `gitignore/Personas/` prototype. Tracking the prototype as a Git submodule without a `.gitmodules` URL causes Cloudflare's repository checkout to fail before the build starts.

## Verification

For the 26 October A11 corrections/lifecycle/crosswalk implementation and validation, see the [audit](ui-ux-audit-2026-10-26.md#a11-validation-and-behavior) and [current delivery summary](ui-ux-implementation-summary-2026-10-26.md). The acceptance record below is historical, not a current full-suite or deployment claim.

`tests/personas.test.ts` executes the actual repository SQL against SQLite. It covers import integrity, full source preservation, repeat-import idempotency after edits, create/persist/reload, pending/accepted/rejected projection behavior, source retention, stale writes, stale conflicting decisions, invalid inputs and the HTTP write boundary. Local runtime smoke checks exercise the routes and create/propose/accept flow on local D1.

Verified 24 September 2026: all 346 repository tests passed, including eight Personas tests; strict TypeScript, targeted ESLint, and the production build passed. Local HTTP checks passed for the hub, persona library/detail, source library/detail, Customer Journey, Market Signals persona lens, source attachment, invalid source excerpts, stale decisions, and a persisted create → propose → accept flow surfaced in both connected views. The synthetic local verification record was removed. This entry does not claim browser visual verification or a deployment.
