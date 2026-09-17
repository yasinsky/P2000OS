# Market Signals decision-support program

> Historical planning record preserved from PR #37. At recovery onto main `cdf3c54`, stakeholder briefing, initial governance analysis, rich email projection, tracking-link redaction, and two-stage email analysis had already shipped. The repaired PR extends those current implementations and keeps migration `0016_industry_governance_analysis.sql` unchanged. Future phases below remain plans, outside this recovery.

## Program 2: Email multi-layer analysis (new — see bottom of file)

Phases D1–D3 below, appended after live production testing of Phase C surfaced a real bug (large marketing emails blow both the analysis latency budget and the chat cost budget) plus a genuine product gap (text-only analysis misses layout/visual signal, and links get read as noise instead of as their own evidence). Jump to "## Program 2" near the end of this file for the full plan; the original Program 1 status below is unchanged and already shipped/in-review.

## Status (updated 2026-09-16)

**Shipped on `main`:** Phase A (stakeholder Briefing view), Phase 0 (governance compliance-shaped analysis + official-source enforcement), Phase C (email → CI rich-evidence projection), D1 (tracking-link redaction + chat scoping) — confirmed by symbol search against `origin/main`, not just commit titles.

**Remaining backlog, with execution lane:** Phase B — portfolio rollup (**Claude**), D2 — link-evidence capture (**Claude**), D3 — visual analysis (**VS Code**, pending a cheap validation step — see its section below), Purge — small cleanups (**VS Code**).

See each phase heading below for its individual shipped/lane status and, where added, a PM/PMM value note.

## Context

Phase A gave stakeholders a plain-language per-company view. Turning the request around ("turn existing functionality into a lightweight decision-support app... apply a personas approach... continue the purge") surfaced three things that block or shape the next step, confirmed by codebase research rather than assumption:

1. **Industry Governance is a mislabeled copy of Competitor tracking where it matters most.** Discovery/topic differentiation is real (`recognition.ts`, `profile-scan.ts`), but the AI analysis prompt hardcodes *"Analyze this single public **competitor** evidence item"* (`lib/competitive-intelligence/analysis.ts`) and forces every insight through competitor-shaped fields (`opportunities`, `strategicImportance`). Zero language handling, zero official-source enforcement. A portfolio rollup built on top of this would surface a regulator's compliance deadline dressed up as a "strategic opportunity" — worse for stakeholders than not shipping it.
2. **Email Intake already extracts richer signal than it delivers to Competitive Intelligence.** `lib/email-intake/types.ts`/`analysis-output.ts` produce quote-anchored evidence objects, business interpretation, and a knowledge graph per email — but confirming a company match today just calls `capturePlainText({content: email.bodyText})`, throwing all of that away in favor of a flat blob.
3. **A handful of UI surfaces don't meet their own stated goal for any persona** (Task Bar, Issue Center, Sources, Settings, Quota Advisor cost hints) — confirmed ops/debugging content by their own copy, with no evidence any non-PMM persona was meant to see them. Phase A's `isBriefingMode` already hides these on the direct stakeholder path; the one real gap found is documented under Purge below.

Decisions locked with the user (in priority order):
- **Fix Industry Governance's AI framing before building the portfolio rollup** — not after, not skipped.
- **Fold in Email Intake → CI enrichment** as part of this program (it's a translation layer over data that already exists, not a new subsystem, per research).
- **File upload is explicitly out of scope** (real infra lift — no R2 binding today — deferred to its own initiative).
- **Portfolio rollup structure**: company-grouped list (the original plan) **plus** a top-signals strip ranked by urgency/score across the whole portfolio.
- **Governance fixes, all three**: compliance-shaped AI schema, official-source enforcement, multilingual handling.

Sequencing: **Phase 0 (governance) and Phase C (email enrichment) are independent subsystems and can be built in parallel; Phase B (rollup) ships last**, since it reads from both and is more useful once governance insights aren't nonsensical and email evidence is richer.

---

## Phase 0 — Industry Governance: compliance-shaped analysis, official sources, multilingual handling — **SHIPPED** (`origin/main`: `complianceType`, `is_official_source`, migration `0016_industry_governance_analysis.sql`)

**Design principle:** extend, don't fork. Reuse `CiInsight`/`ci_insights`, `ranking.ts`, and every existing UI/repository wiring. Add a handful of nullable columns and branch the AI prompt on `company.category` — no new table, no new insight type, no new ranking model.

### 1. Schema: additive, nullable columns on `ci_insights`

New migration (next number after `0015_ai_quota_scopes.sql`): add `effective_date TEXT`, `jurisdiction TEXT`, `applicability TEXT`, `compliance_type TEXT` (free values like `mandatory`/`guidance`/`consultation`/`informational`), `detected_language TEXT`. All nullable; populated only when the source company's `category` is `industry_governance`. `lib/competitive-intelligence/types.ts` `CiInsight` gets these as optional fields; `repository.ts` `mapInsight`/`insertInsight` pass them through untouched for competitor insights (always `null`).

### 2. Prompt branching: pass category into the analysis task

Today "evidence category isn't even passed into the analysis task input" (confirmed by research). In `lib/competitive-intelligence/service.ts` (wherever the evidence-analysis task is built, feeding `analysis.ts`), pass `company.category` alongside existing evidence fields. In `lib/competitive-intelligence/analysis.ts`, branch the instruction text:
- `competitor` (unchanged): existing "Analyze this single public competitor evidence item..." prompt and schema.
- `industry_governance` (new): instructs the model to extract compliance-relevant fields (effective date, applicability — who/what this affects, jurisdiction, and whether it's mandatory/guidance/consultation/informational) instead of opportunities/strategic-positioning framing, and to **self-detect the source language and analyze in English regardless of input language**, reporting the detected language. No separate translation service — the LLM already handles this natively, so this is a prompt-only change, not new infrastructure.

`lib/competitive-intelligence/analysis-output.ts` gets a second validated output shape (or a conditional branch in the existing one) for the governance fields, still going through the same deterministic exact-quote validation as today.

### 3. Official-source enforcement

Add `is_official_source INTEGER NOT NULL DEFAULT 0` to `ci_sources` (same migration as above), surfaced as a checkbox ("This is an official source — regulator, standards body, or similar") on `AddSourceForm`/`AddEvidenceForm` (`components/competitive-intelligence-actions.tsx`), shown only when the target company's category is `industry_governance`. Extend `assessBriefReadiness` (`lib/competitive-intelligence/brief-readiness.ts`) to take a `category` parameter: for `industry_governance`, require at least one evidence item whose source is flagged official, in addition to the existing distinct-hash/recency/insight-count checks. This is the concrete mechanism for "AI should stick to a relatively rigid scanning approach" — a governance brief simply can't go "ready" on unofficial chatter alone.

### 4. UI

Insight detail page (`app/competitive-intelligence/insights/[insightId]/page.tsx`) renders the new fields (effective date, jurisdiction, applicability, compliance type, detected language badge) instead of the opportunities/strategic-importance block when `insight.complianceType` is set. `ScoreBreakdown` (`components/competitive-intelligence-ui.tsx`) either hides the now-meaningless dimensions for governance insights or keeps them (still useful for ranking) but visually de-emphasizes them — recommend hiding, since "strategic importance" language doesn't apply.

### Non-goals

No separate translation microservice, no per-language model routing, no new insight/evidence type, no change to `competitor`-category behavior.

---

## Phase C — Project Email Intake's rich extraction into Competitive Intelligence — **SHIPPED** (`origin/main`: `captureEmailIntelligence`, `lib/email-intake/ci-projection.ts`)

**Key research finding that reshapes this from the original sketch:** company-match confirmation and the rich AI analysis (`regenerateEmailAnalysis`, triggered only by the explicit "Save and analyze intelligence" button) are **fully decoupled, independently-triggered actions** — neither depends on the other, and an email can have a confirmed match with zero analyses, or a completed analysis before any match is confirmed. The confidential-provider approval gate (`lib/ai-routing/candidate-selector.ts`) is also closed by default in `.env.example`, so in most deployments **no rich analysis will exist most of the time** — this must degrade to exactly today's behavior, not regress it.

### Design

New service method, e.g. `lib/competitive-intelligence/service.ts`: `captureEmailIntelligence({ companyId, subject, analysis })` — builds CI evidence content from the analysis's `businessInterpretation`/`evidenceObjects` (a readable rendering, not raw body text) and attaches `evidenceObjects`/`knowledgeGraph`/`narrative` as structured `metadata_json` (CI evidence is one row per source document; metadata already carries structured arrays elsewhere, e.g. `citations` — this follows that existing pattern rather than one CI evidence row per evidence object, per research). CI evidence is append-only/versioned, so this always **adds a new evidence version**, never mutates an existing row.

Two call sites, both additive (existing behavior stays the fallback):
1. `app/api/v1/email-intake/emails/[emailId]/match-company/decision/route.ts` ("confirm"): before falling back to today's `capturePlainText(bodyText)`, check `listAnalyses(emailId)` for a `status === "completed"` entry (latest version — must skip `"unresolved"` rows, per the supersedes-chain finding). If one exists, call `captureEmailIntelligence` instead; if not, keep today's plain-text capture unchanged.
2. The email-analysis completion path (wherever `regenerateEmailAnalysis` resolves successfully, in `lib/email-intake/analysis.ts` or its route): if `email.matchedCompany` is already confirmed, call `captureEmailIntelligence` to add a richer evidence version on top of whatever was captured earlier. If not yet matched, do nothing — evidence capture still waits for a human-confirmed match, preserving the existing "suggestion-only, human-confirmed" boundary.

### Non-goals

No automatic company-match suggestion from analysis content (research confirmed no such wiring exists; plausible future idea, not in scope here). No new CI evidence row per evidence-object. No change to the confidential-provider approval gate itself — deployments where it's closed keep getting exactly today's plain-text capture.

---

## Phase B — Portfolio-wide rollup — **NOT SHIPPED · lane: Claude** (`listInsightsSince`, `groupTopInsightsByCompany` confirmed absent from `origin/main`)

Ships after Phase 0 and Phase C are in reasonable shape. **Both are now shipped** (2026-09-16), so the governance exclusion below should be lifted as part of this phase, not carried forward as a caveat.

**PM/PMM value note (added 2026-09-16):** the rollup is the artifact stakeholders will actually judge PMM OS by — its job is to make the *more urgent* item win attention regardless of whether it's a competitor move or a compliance deadline. That only works if governance and competitor insights are visually distinguishable in the same ranked list, not just technically present. DoD addition: a stakeholder with zero context can tell, for each top-strip item, whether it's a competitor move or a compliance obligation, without opening it.

### 1. Repository: recency-filtered cross-company query

`lib/competitive-intelligence/repository.ts`: `listInsightsSince({ since, limit })`, extending the existing cross-company `listInsights()` SQL (reuse `insightSelect`/`mapInsight`) with a `WHERE i.generated_at >= ?` clause, still respecting `c.status = 'active'`.

### 2. Ranking: cap per-company dominance

`lib/competitive-intelligence/ranking.ts`: `groupTopInsightsByCompany(insights, perCompanyLimit)` — pure, in-memory grouping over already-fetched insights (avoids a SQL window-function dependency).

### 3. Route and layout — becomes the new `/briefing` landing

Recommendation (stated, not re-asked): **promote this to replace the current bare company picker at `/competitive-intelligence/briefing`**, rather than maintaining two separate stakeholder landing pages. Per-company pages (`.../companies/[companyId]/briefing`) are unchanged and still reachable by clicking into a company section.

Layout, per the locked decision:
- **Top-signals strip**: top ~5 insights across the whole portfolio in the period (`listInsightsSince` + `groupTopInsightsByCompany(insights, 1)`, sorted by `finalScore`), rendered with the existing `StakeholderHeadlineCard` — construct its `headline` prop directly from `{ title: insight.title, summary: insight.summary }` (no markdown parsing needed here, unlike Phase A's per-brief cards).
- **Company-grouped list** below: `listInsightsSince` + `groupTopInsightsByCompany(insights, 2)`, one section per company (company name heading + its capped insights + a link into that company's briefing page).
- **Industry Governance insights**: ~~include them once Phase 0 ships (they'll have sensible fields by then); until Phase 0 lands, exclude `industry_governance`-category companies from the rollup query entirely rather than show broken output~~ **Phase 0 has shipped — include `industry_governance`-category companies in the rollup from the start**, rendering their compliance fields (mandatory/guidance/consultation, jurisdiction, effective date) with distinct visual treatment in both the top-signals strip and company-grouped list, not the competitor `opportunities`/`strategicImportance` framing. No temporary category filter needed.

### Non-goals

No email/Slack delivery — pull-only, same as Phase A. No new roles/permissions.

---

## Purge — small, independent cleanups (not blocking the above) — **NOT SHIPPED · lane: VS Code** (nav still labeled "Briefs" on `origin/main`; insight annotations are working functionality and excluded from deletion)

Findings from the persona audit that are real but shouldn't hold up Phases 0/B/C:

- **"Briefs" vs "Briefing" naming collision**: two nav items, easily confused by anyone but the PMM who built them. Recommend renaming the "Briefs" nav label (technical/audit view with provenance, copy/download) to something like "Brief Archive" — cheap, no functional change, removes the ambiguity. Not urgent enough to block Phase 0/B/C.
- **Two competing "accept AI suggestion" UIs** on the company detail page (`CompanyProfileReview`/knowledge-candidate review vs. `EvidenceProfileProposalReview`) — reads as leftover scaffolding from iterative construction. Worth consolidating into one review queue eventually; scope it as its own small ticket, not part of this program.
- **Quota Advisor cost hints and Task Bar remain visible if a stakeholder clicks "View full brief" / "Open full company workspace" from the Briefing page** — a real gap in Phase A's isolation. Recommendation: **accept this as-is.** Those links are an explicit, deliberate exit into the full PMM tool ("for anyone who wants to dig in"); building a second read-only detail view to preserve isolation one hop deeper is a much bigger lift for a cosmetic issue (a stakeholder seeing "Est. $0.04" once). Flagging this call explicitly in case the user disagrees.
- **Insight annotations are working, user-visible functionality — retain them.** Verified on `main` (`82db03f`, 2026-09-17): `app/competitive-intelligence/insights/[insightId]/page.tsx:26` calls `repository.listAnnotations("insight", insightId)`, and lines 100–104 render the "Annotations" section and its form. `app/api/v1/competitive-intelligence/annotations/route.ts:11–13` explicitly accepts `entityType === "insight"`. The earlier write-only finding was incorrect; [Purge Feature sequence 2](https://app.notion.com/p/3dd6d162c0638128ae53c63f8e319bd5) is cancelled as invalid. Deleting this path would remove working functionality.
- Task Bar, Issue Center, Sources, Settings, and inline Quota Advisor cost hints are confirmed PMM-operator-only by their own copy — no change needed for the PMM's own view; Phase A already hides them on the direct stakeholder path.

## Verification (each phase)

- **Phase 0**: unit tests for the governance prompt-selection branch and the extended `assessBriefReadiness(..., category)`; migration applies cleanly; manually generate an insight for a seeded `industry_governance` company with a non-English evidence sample and confirm compliance fields populate and the detected-language note appears.
- **Phase C**: unit tests for `captureEmailIntelligence` metadata shape; manually exercise both orderings (analyze-then-match, match-then-analyze) against a local Supabase/email-intake setup if credentials are available, or at minimum verify the fallback path (no completed analysis) still produces exactly today's plain-text evidence.
- **Phase B**: `npm run lint` / `npm run test` / `npm run build`; manually seed insights across 2+ companies with staggered `generated_at` dates and confirm the top-signals strip and per-company grouping both respect the recency window and per-company cap.

---

## Phase A (done) — per-company stakeholder Briefing view

Shipped this session: `lib/competitive-intelligence/stakeholder-brief.ts` (pure helpers `isBriefNotReady`/`stripBriefSections`/`parseWhatChangedHeadlines`), `components/competitive-intelligence-stakeholder-ui.tsx` (`StakeholderHeadlineCard`), `app/competitive-intelligence/companies/[companyId]/briefing/page.tsx`, `app/competitive-intelligence/briefing/page.tsx`, and `app-shell.tsx` nav/`isBriefingMode` changes. All read-only, zero new data model, zero new AI pipeline. Verified: lint clean, 257/257 tests passing, production build compiles, and manually walked end-to-end against a real generated brief in a local dev server. Open as a PR on branch `feature/stakeholder-briefing`.

---

# Program 2: Email multi-layer analysis

## Context

Live-verifying Phase C in production (forwarding real marketing emails and triggering analysis/chat) surfaced a real, reproducible failure: a genuine forwarded newsletter's raw source is ~122KB (~30K tokens), almost entirely from dozens of very long ESP tracking-redirect URLs (HubSpot/Marketo/Workiva-style, 500+ characters each) repeated throughout the body. Confirmed root cause via code, not guesswork:

- `buildEmailAnalysisSources` (`lib/email-intake/analysis.ts`) sends `email.bodyText` **verbatim, untouched** as the AI's input body — no trimming anywhere in the pipeline (confirmed by grep across `analysis.ts` and `parser.ts`).
- The analysis task's budget (`buildEmailAnalysisTaskOptions`, `lib/email-intake/analysis-output.ts`: `maxCostUsd: 0.2`, `maxLatencyMs: 180_000`, 2 attempts) gets exhausted processing a ~30K-token input → `"provider timed out and retry policy exhausted"`.
- The chat task (`submitEmailChatTurn`, `lib/email-intake/chat.ts`) reuses the same full body every turn against a much smaller `maxCostUsd: 0.05` — the *pre-flight* cost estimate alone exceeds budget before any call is attempted (`lib/ai-routing/execution-controller.ts:283-288`) → `"cumulative cost limit prevented another attempt"`.

Beyond just fixing the bug, the user wants the fix to also close two real product gaps surfaced by the same investigation: (1) analysis is text-only today, so it can never see layout, visual hierarchy, typography, or branding — genuinely useful competitive signal for a marketing email; (2) every link in the email is either bloating the text prompt or being ignored, when some of those links point to real destination content (landing pages, pricing pages) that should become its own evidence, not noise.

Design principle, confirmed with the user: **links keep their full, unmodified URLs everywhere they're stored — only the AI-facing prose body text excludes the raw URL text.** Stripping query parameters was explicitly rejected because it would break the ability to later visit and check the actual destination content.

Decisions locked with the user:
- **Link auto-fetch**: automatic, capped — no human-review gate before fetching a classified "real content" link (same trust level CI's existing scheduled source scans already have).
- **Visual analysis sequencing**: build last, as its own phase — it requires adding real multimodal support to the shared AI Reasoning Router (touches every module, not just email-intake), so it's the highest-risk piece and shouldn't be bundled with the lower-risk, email-intake-scoped fixes.

Sequencing: **D1 (text-layer fix + chat scoping) → D2 (link evidence capture) → D3 (visual analysis, router-level)**. D1 alone fixes the reported production bug; D2 and D3 are the product-gap extensions the user asked for on top of it.

## Phase D1 — Stop sending raw tracking URLs to the AI; scope chat to something smaller — **SHIPPED** (`origin/main`: `lib/email-intake/link-redaction.ts`)

**New pure module**: `lib/email-intake/link-redaction.ts`

```ts
export function redactLinksForAnalysis(
  bodyText: string,
  links: EmailIntakeRawLink[],
): { text: string; placeholders: Map<string, string> } // placeholder -> original url
```

For each link in the already-existing, already-capped-at-30 `EmailIntakeRawLink[]` (populated by `extractPreservedEmailArtifacts` in `lib/email-intake/raw-evidence.ts` — reused as-is, no changes needed there), find literal occurrences of `link.url` in `bodyText` and replace with a short stable placeholder like `[link 3: info.tangelo-software.com]` (index matches the link's position in the array, so it lines up with the `deterministicLinks` list already passed separately into the AI's input and already validated against verbatim in `analysis-output.ts`'s `validateRawExtraction`). The **stored, preserved raw source is never touched** — this function only changes what gets constructed as the AI-facing body at call time, consistent with the app's existing "raw source is authoritative" principle. `link.url` itself is never modified anywhere — only excluded from the prose text handed to the model.

**Call sites** (both already assemble the body the same way — this is a drop-in swap, not new plumbing):
- `buildEmailAnalysisSources` (`lib/email-intake/analysis.ts`) — route `sources.body` through `redactLinksForAnalysis` before it reaches `router.execute`.
- `submitEmailChatTurn` (`lib/email-intake/chat.ts`) — same swap for the chat task's body input.

**Chat context scoping (second half of the fix)**: once an email has a completed analysis, its persisted `EmailIntakeSemanticSegment`s (`lib/email-intake/semantic-index.ts`, `buildEmailSemanticSegments` — already generated and stored today, just never read by chat) are smaller, pre-summarized text. Change `submitEmailChatTurn` to prefer the segments when they exist, falling back to the redacted body when no analysis has run yet (chat must keep working pre-analysis). Note the `entire_email` segment itself isn't currently size-bounded either — apply `redactLinksForAnalysis` there too when segments are generated, so the fallback chain is consistently small at every level.

No schema changes, no new AI task kind, no budget increases needed — this directly targets the actual token bloat rather than raising limits to compensate for it.

## Phase D2 — Capture real destination content behind email links as its own evidence — **NOT SHIPPED · lane: Claude** (`classifyEmailLink`, `ei_email_link_evidence` confirmed absent from `origin/main`)

**PM/PMM value note (added 2026-09-16):** the underlying gap (real destination links either bloating the prompt or contributing nothing once redacted by D1) is a reproduced production finding, not an inferred one — same evidence tier as D1. Business value: grows CI's evidence volume/freshness (README's own stated pillars) at zero additional operator effort, since the operator is already forwarding the email. PMM framing: "PMM OS gets smarter about a company every time you forward an email about them" — no new workflow to adopt.

**Deterministic link classifier** (the "rigid framework" — no AI judgment, explicit rules only): new pure function in `lib/email-intake/link-classification.ts`:

```ts
export type LinkClassification = "content_candidate" | "tracking_noise";
export function classifyEmailLink(link: EmailIntakeRawLink): LinkClassification
```

Deny → `tracking_noise` when: path contains `/unsubscribe`, `/preferences`, `/opt-out`, `/optout`; hostname matches known ESP click-tracking/redirect patterns (seed the list from patterns already observed in real test data this session — `info.*.com/e3t/`, `go.*.com` tracking redirectors — plus well-known ones like `list-manage.com`, `mailchi.mp`, `click.*`); label/visible text matches generic chrome ("Unsubscribe", "Privacy Policy", "View in browser", "LinkedIn", "Facebook", "Twitter"/"X" and other social icon alt-text). Everything else is `content_candidate`, deduplicated by hostname and capped at the first 5 distinct-domain candidates (matches the "automatic, capped" decision).

**Fetch**: reuse `acquirePublicDocument` (`lib/competitive-intelligence/collection.ts`) **verbatim** for each candidate — confirmed by research to be a clean standalone function with no CI-specific dependencies (both existing call sites, `performSourceScan` and `useArchivedSnapshot`, already prove it's safely callable from a new context). All its existing safety properties apply unchanged: SSRF/private-IP blocking, robots.txt enforcement, content-type allowlist, byte-size/timeout limits.

**Storage**: CI evidence (`persistAndProcessEvidence`) requires a non-nullable `companyId` — confirmed no company-less evidence path exists today, and an email may have no confirmed company match yet. So link evidence is captured into **email-intake's own storage first**, not CI evidence directly: new Supabase migration adding table `ei_email_link_evidence` (id, email_id, user_id, url, title, normalized_content, content_hash, fetched_at, classification, fetch_status, failure_reason), RLS owner-scoped exactly like `ei_corrections` (select + insert-own policies — **get the UPDATE-policy lesson from this session right up front**: this table is append-only/insert-only, so no UPDATE policy should be needed at all, avoiding the exact gap PR #31 just fixed elsewhere).

**Bridge to CI** (extends the Phase C pattern already shipped, doesn't replace it): when a company match is later confirmed (`match-company/decision` route, already modified in Phase C), also project each stored `ei_email_link_evidence` row into its own CI evidence item via the same `persistAndProcessEvidence` primitive `captureEmailIntelligence` already uses — one CI evidence row per fetched link (they're genuinely distinct source documents, unlike the single synthesized executive-brief text), tagged `metadata.acquisition: "email_link_evidence"`.

**Trigger**: runs automatically alongside "Save and analyze intelligence" (same button, per the "automatic" decision) — not a separate action.

## Phase D3 — Visual analysis (deferred until D1/D2 ship; router-level, higher risk) — **NOT SHIPPED · lane: VS Code · pending validation** (`runVisualAnalysis` confirmed absent from `origin/main`)

**PM challenge (added 2026-09-16):** unlike D1/D2, this need was inferred from a code investigation, not from a reproduced failure or a user ask — no discovery-debt resolution exists yet. Recommended validation before scheduling build time: manually review 3–5 already-captured Safe Visual Record PNGs for real companies and check whether any contain a signal the existing text pipeline actually missed. If none do, deprioritize below Phase B/D2. If it proceeds: DoD is an operator can trigger visual analysis on an email with an existing Safe Visual Record and see structured layout/typography/branding output in its own UI section, with the full existing regression suite passing unchanged (zero blast radius on the shared provider adapters). Example user-value scenarios: a competitor's hero shifting from a feature list to an ROI calculator (invisible to text if image-rendered), a new brand color/logo ahead of an announced rebrand, or pricing-tier visual emphasis signaling a go-to-market shift a flat text list wouldn't show.

Confirmed via research: the AI Reasoning Router has **no real multimodal support today**. `requiresVision` exists on `AiTaskRequest` (`lib/ai-routing/contracts.ts`) but is never set to `true` by any real caller; model `vision` capability is a synthetic proxy (`vision: isReasoning`) in `model-registry.ts`, not real; neither provider adapter (`lib/ai-providers/openai-provider.ts`, `anthropic-provider.ts`) builds an image content block — both only ever send text. This is a moderate lift across shared router code, not a flag flip.

**Simplification found during research**: no new `TaskKind` is needed. `taskKinds` (`contracts.ts`) is a fixed union already including generic kinds like `"extraction"`/`"reasoning"` that email-intake's module policy already allows — reuse one of those for the visual-analysis task and rely on `requiresVision: true` (already-existing field) for model-capability gating. This avoids touching `module-policy-registry.ts`'s `allowedTaskKinds` at all.

**Required changes**:
1. `contracts.ts`: add an `attachments?: Array<{ type: "image"; data: string /* base64 */; mediaType: string }>` field to `AiTaskRequest`.
2. `model-registry.ts`: mark models with **real, verified** vision support (check actual current provider capabilities at implementation time — don't reuse the `isReasoning` proxy).
3. Provider adapters: when `request.attachments` is present, append the provider-specific image content block (OpenAI Responses API image input; Anthropic Messages API base64 image content block) alongside the existing text prompt in `buildTaskPrompt`/each adapter's request builder.
4. New `lib/email-intake/visual-analysis.ts`: `runVisualAnalysis(emailId)` — fetches the existing Safe Visual Record PNG bytes **server-side** (confirmed already proven feasible: `mintPreviewSignedLink`/`inspectStoredObject` in the Phase 4 preview pipeline already download artifact bytes server-side via the service-role/user-scoped Supabase client, not just browser-facing signed URLs), base64-encodes, submits as its own task: `requiresVision: true`, `maxCostUsd: 0.10`, `maxLatencyMs: 90_000`, `qualityTier: "standard"` (precedent-based, sized well below the text-analysis budget since it's a single-image call, not large structured extraction). Guard on the Safe Visual Record actually existing yet (distinct artifact from the parked "Delivery record" bug — confirm at implementation time these are genuinely independent before assuming no interaction).
5. New output shape `EmailIntakeVisualAnalysisOutput` (layout description, visual hierarchy, typography observations, branding elements, visual patterns) stored as its own versioned record (new sibling table, e.g. `ei_email_visual_analyses` — independent success/failure lifecycle from text analysis, shouldn't be forced into the same row).
6. UI: new sub-section on the email detail page surfacing the structured visual output; feed its (small) summary into chat context as a third fallback tier once available.

## Verification (each phase)

- **D1**: unit tests for `redactLinksForAnalysis` (placeholder substitution, repeated-link handling, doesn't corrupt `deterministicLinks` validation) in `tests/email-intake.test.ts`; live re-test against the same real Tangelo email that originally failed — confirm analysis completes instead of timing out, and chat answers instead of hitting the cost ceiling.
- **D2**: unit tests for `classifyEmailLink` against real observed link samples (tracking vs. content); migration applies cleanly to local + production D1/Supabase; live test confirms `ei_email_link_evidence` rows are created for a real forwarded email's genuine content links and NOT for its unsubscribe/social/tracking links; confirm CI evidence projection fires correctly once a company match is confirmed.
- **D3**: unit tests for the new adapter image-block construction (mocked); manual live test — trigger visual analysis on an email with a generated Safe Visual Record PNG and confirm structured layout/typography output is returned; confirm the existing text-only path for every other module is completely unaffected (regression tests for CI evidence analysis, which also runs through these same provider adapters).
