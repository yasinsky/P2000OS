# Implementation prompt: Competitive Intelligence reliability and recovery

This prompt turns `docs/competitive-intelligence-improvement-plan.md` into an
implementation instruction for the current P2000OS repository.

## Approved decisions

These decisions resolve the human-input blocks in the improvement plan and are
requirements, not optional suggestions:

1. **AI execution uses at most three total attempts**, including the initial
   attempt. It does not use three retries after the initial attempt.
2. **The shared AI Reasoning Router is in scope where it is the root cause.**
   Correct shared failure classification, diagnostics, and attempt ordering
   centrally. Keep unrelated modules on their existing default attempt count;
   Competitive Intelligence may use the approved three-attempt allowance within
   a global hard ceiling.
3. **Ordinary evidence annotations remain passive.** Adding context never starts
   AI work or changes a company profile by itself.
4. **Profile enrichment from reviewed evidence is explicit.** A user must choose
   **Propose profile update** before evidence and optional annotation context can
   generate profile-field suggestions. Suggestions always require human review
   before application.
5. **Processed evidence remains immutable and retained.** Mark it
   `reviewed`/`profile-linked` in separate workflow metadata and retain its links
   to the affected company-profile fields. Do not archive, delete, or mutate the
   evidence record after a profile proposal is handled.
6. **Archived web content is a user-selected recovery action, never an automatic
   fallback.** The user must explicitly supply or select a public snapshot. Show
   both snapshot and original-source provenance. Do not search for cached copies
   autonomously, choose an archive provider silently, bypass robots or
   authentication controls, or weaken the live-source collector's security
   boundary.
7. **Operational issues mean something is malfunctioning or externally
   blocked.** Mere absence or insufficiency of useful data is an honest outcome,
   not an operational issue. A user decision about sufficiency may be an
   awaiting-review item, but it must not inflate failure counts.

## Prompt

```text
You are working in the current P2000OS repository. Implement the complete
Competitive Intelligence reliability, observability, discovery, and recovery
improvement described in:

- docs/competitive-intelligence-improvement-plan.md
- docs/competitive-intelligence.md
- docs/ai-reasoning-router.md

The improvement plan is product intent and investigation context. The current
repository and tests are technical truth. The approved decisions above resolve
the plan's human-input blocks and take precedence over ambiguous wording in the
plan.

Baseline and preservation

- The investigation baseline is commit 89795fc, "Implement company profile
  enrichment workflow". Work from the current tree; do not reset or discard
  later user changes.
- Inspect git status before editing. Preserve unrelated tracked and untracked
  work.
- Do not overwrite the improvement plan or this implementation-prompt file.
- Do not update or publish Notion documentation unless explicitly requested.
- Preserve AI Cost Lab behavior, existing evidence immutability, security
  boundaries, and unrelated application behavior.
- Use current project conventions and add dependencies only when they materially
  reduce implementation risk.

Outcome

Make Competitive Intelligence operationally understandable and recoverable:

1. Every collection, scan, analysis, profile proposal, and brief-generation task
   is visible from every Competitive Intelligence screen.
2. Counts represent distinct current actionable records in active company scope
   and deep-link to the exact filtered queue.
3. Archived companies retain configuration and history but disappear from active
   views and scheduled collection.
4. Failures distinguish what succeeded, what remains safe, what failed, why it
   failed, whether retry is safe, and the next available action.
5. Initial discovery covers the controlled source taxonomy, records all bounded
   candidate decisions, and promotes only relevant selected material into
   immutable evidence.
6. User resolution outcomes become structured, versioned signals for
   deterministic routing and discovery-policy improvement.
7. Reviewed evidence can explicitly propose evidence-backed company-profile
   changes while keeping annotation, proposal, review, and application as
   separate steps.

Start with repository and data discovery

Before editing:

- Read README.md, package.json, .openai/hosting.json, db/schema.ts, db/index.ts,
  all D1/Drizzle migrations and setup scripts, the Competitive Intelligence
  routes/components/services/repository/tests, and the complete AI Reasoning
  Router implementation and tests.
- Inspect the current local D1 data and confirm the Northstar, Tangelo, CtrlPrint,
  and Workiva cases described in the improvement plan. Do not infer destructive
  remediation from names alone; resolve exact IDs and current states.
- Run relevant baseline tests and record any pre-existing failure.
- Determine the deployed runtime's real scheduling/background-work support.
  Durable operation records are required; do not claim request-independent
  execution unless the runtime actually supports it.
- Trace every existing Overview/sidebar metric to its query and destination
  route before changing UI copy or links.

Non-negotiable behavior

- Raw evidence is append-only and immutable. Workflow state, review state,
  aliases, retrievals, and profile-field relationships live in separate records.
- Historical operations, checks, attempts, analyses, suggestions, and issues are
  never rewritten to pretend a later retry succeeded. Resolve by linkage.
- Never recollect immutable evidence when only analysis or persistence linkage
  needs retry.
- Never fabricate AI output, progress, issue counts, or background reliability.
- Never request, store, expose, or label hidden chain-of-thought as reasoning.
- Keep provider credentials, fetch logic, diagnostics, and AI execution
  server-side.
- Do not bypass robots, authentication, paywalls, network safety checks, or
  unsupported media boundaries.
- Every mutation must be validated, idempotent where repeat submission is
  plausible, and concurrency-safe.

1. Correctness and shared AI Reasoning Router

Fix the underlying router behavior centrally where Competitive Intelligence
depends on it:

- Preserve a safe provider error code, a bounded sanitized message, provider
  request ID when safe, response category, and validation category for each
  attempt. Never persist credentials, prompts, evidence bodies, raw provider
  errors, or full outputs in diagnostics or Cost Lab metadata.
- Do not collapse every `invalid_response` into generic `provider_error`.
  Normalize at least:
  transient timeout, rate limit, temporary provider/server failure,
  authentication/authorization failure, deterministic request rejection,
  refusal, incomplete/token-limited response, invalid provider response,
  invalid JSON, schema failure, and deterministic module validation failure.
- Use same-model retry only for a clearly transient timeout, rate limit, or
  temporary provider failure. A deterministic request rejection,
  authentication failure, refusal, invalid response, or repeated non-transient
  failure must move to the planned fallback when one is eligible.
- A bounded repair/refinement attempt is allowed only when the existing output
  is substantively usable and the failure is repairable, such as JSON/schema
  repair or a token-limit-specific bounded request adjustment. Do not disguise a
  complete re-analysis as repair.
- Competitive Intelligence gets at most three total attempts, including the
  initial attempt. Preserve the existing lower default for unrelated modules.
  Enforce a global hard ceiling of three and keep cumulative cost, latency,
  per-model, and distinct-model limits.
- Plan fallback order before execution and make it reachable. A typical
  non-transient primary failure should produce primary -> fallback, leaving the
  third attempt available only when policy and failure category justify it.
- Version changed router and module policy contracts. Historical attempts retain
  their original policy version.
- Start processing/task-run records before invoking AI and close them on every
  return, throw, disconnect, or reconciliation path.

Add focused router tests for error normalization, safe diagnostics, same-model
retry, immediate fallback, repair eligibility, three-total-attempt enforcement,
cost/latency ceilings, and unchanged default behavior for another module.

2. Canonical URL and persistence correctness

- Normalize and deduplicate requested URLs before fetch and final canonical URLs
  after redirects.
- Merge slash/non-slash, fragment, tracking-query, redirect, and normalized-hash
  convergence without losing requested URL aliases.
- Persist scan-to-evidence associations atomically or with idempotent upsert
  semantics. A duplicate association must not leave a half-successful scan
  incorrectly marked failed or successful.
- Preserve a scan manifest with requested URL, final URL, aliases, source class,
  decision, score components, status, safe error, and linked evidence.
- Record the exact safe database/constraint category, stage, and canonical URL
  when persistence genuinely fails.
- Add **Retry from collected evidence** when collection already succeeded.

Create Tangelo-style regression fixtures and prove that `/solutions` and
`/solutions/` converge to one association while both requested aliases remain
traceable.

3. Active versus archived scope

- Make active company scope explicit in repository methods rather than relying
  on callers to remember filters.
- Exclude archived-company sources from default Sources views, active totals,
  due scans, issue counts, task summaries, evidence/insight defaults where
  appropriate, and all scheduled collection.
- Preserve archived sources, evidence, checks, scans, analyses, suggestions,
  revisions, and operations.
- Add **Show archived** filters that expose clearly labeled read-only/suspended
  records.
- Preserve and restore a source's prior enabled configuration when its company is
  archived and later restored. Restoration must not invent a new source state.

4. Durable operation ledger and global task bar

Add `ci_operations` as the cross-workflow operational projection while existing
domain tables remain authoritative. Include:

- identity, operation type, parent, idempotency/correlation key, retry-of link;
- optional company, source, evidence, scan, analysis, suggestion/proposal, and
  brief scope;
- queued, running, awaiting_review, partially_succeeded, succeeded, blocked,
  unresolved, failed, and stale state;
- stage, completed units, total units, concise message;
- safe error code, retryability, attempt count;
- initiator, created/started/heartbeat/completed timestamps;
- result route and resolved-by relationship.

Create an operation before work starts, durably update it at meaningful stages,
heartbeat long work, and finalize it on every code path. Add stale reconciliation
with operation-specific thresholds and safe resume/mark-failed behavior.

Add `GET /api/v1/competitive-intelligence/operations?state=active` and a sticky
task bar directly under the Competitive Intelligence top bar on every module
route:

- collapsed: active count, most relevant task, company, stage, elapsed time;
- expanded: queued/running/awaiting-review groups and one progress row per task;
- exact entity/result link for every row;
- completion/failure notification when a task leaves the active set;
- faster polling while active, slower while idle, and immediate refresh after a
  local action.

Do not rely on component-local `pending` as the only status. If execution remains
request-owned, say so truthfully. Use a supported server queue/workflow and
return `202 { operationId }` only if the deployed runtime supports it.

5. Issue Center and actionable language

Add `/competitive-intelligence/issues` and navigation. Support exact filters for:

- source/access faults;
- scan/collection/persistence faults;
- unresolved analyses and profile extractions;
- reviews awaiting a user decision.

Add stable current-issue, immutable occurrence, and structured-resolution-signal
storage equivalent to `ci_operational_issues`, `ci_issue_events`, and
`ci_resolution_signals`.

- Fingerprint by stage + safe code + normalized entity scope.
- Increment recurring occurrences instead of creating inflated Overview counts.
- Count only open issues in active company scope.
- Treat lack of relevant evidence, empty valid suggestions, or confirmed
  information insufficiency as honest outcomes, not system issues.
- Awaiting-review counts may include a real decision the user must make, but keep
  them visually and semantically separate from malfunctions.
- Every count and primary action must deep-link to the exact filtered Issue
  Center queue or exact entity screen. Verify route and query parameter behavior
  with UI tests; do not use placeholder links.

Each issue card must show affected company/entity, stage, safe code, preserved
work, failed work, occurrence count, last attempt, retry safety, primary and
alternative actions, resolution history, and technical IDs in a disclosure.

Use distinct language:

- `blocked`: an external policy/access rule prevents work;
- `unresolved`: evidence is safe but analysis is unacceptable;
- `partially succeeded`: useful bounded output exists and a later step failed;
- `failed`: no useful result exists because the system/persistence failed;
- `awaiting review`: the system completed a proposal that needs a decision.

Never label a zero-page homepage failure as partial success.

Implement specific recovery:

- `ROBOTS_BLOCKED`: no automatic repeated retry; offer allowed alternative
  source, public link/text submission, source disable, or explicit policy
  recheck.
- `PROFILE_EVIDENCE_PERSISTENCE_FAILED`: list preserved evidence and allow retry
  from evidence without refetch.
- `RETRY_LIMIT_REACHED`: show safe provider/model attempt categories and allow
  analysis retry that creates a superseding version without recollection.

6. User-selected archived snapshot recovery

Provide a user-selected recovery action for a blocked, unavailable, or changed
live page:

- Label it **Use archived snapshot** or equally explicit language.
- Never invoke it automatically.
- Require the user to supply or explicitly select a public snapshot URL.
- Reuse the collector's URL/network/content-type/size/timeout safety checks for
  the snapshot URL. Do not add autonomous internet-wide archive search.
- Keep original target URL, snapshot URL, archive host/provider when known,
  snapshot timestamp when known, retrieval timestamp, acquisition method, and
  user initiator as provenance.
- Display the archive source distinctly beside the URL preview. A safely derived
  local/static icon or allowlisted favicon may be used, but fetching arbitrary
  favicon URLs must not create a new SSRF/tracking path. Text labeling remains
  mandatory and cannot rely on the icon alone.
- Warn that archived content may be stale. Treat claims as snapshot-dated, not
  current.
- Store accepted content as immutable evidence only after the user-selected
  snapshot passes the normal support, relevance, and uniqueness gates.
- Record the recovery choice and whether it resolved the issue.

If no archive service integration is already configured, implement the manual
public-snapshot URL path and a replaceable adapter boundary. Do not choose a
third-party archive vendor, add a credentialed integration, or claim automatic
snapshot discovery.

7. Targeted initial discovery

Split initial scan into durable bounded stages:

1. homepage validation;
2. source discovery;
3. candidate qualification;
4. evidence seed;
5. profile and signal analysis;
6. separate review of source decisions, profile suggestions, and corrections.

Use the controlled taxonomy from the improvement plan: corporate website,
product documentation, blog, release notes, newsroom, press release service,
LinkedIn, YouTube, podcast with transcript, business database, web archive,
public newsletter, and event website.

- Clearly distinguish collectable public HTML/text, adapter-required,
  manual/authentication-required, and blocked/unsupported candidates.
- Seed only from configured company/product/social URLs, sitemap/robots
  references, bounded same-domain navigation, and an explicitly configured
  bounded search provider.
- Use controlled company-specific queries only when such a provider already
  exists. Do not perform autonomous internet-wide search.
- Score deterministically using source-class match, same-company confidence,
  access support, recency signals, uniqueness, and PMM relevance.
- Promote only supported, relevant, unique, or explicitly user-selected content.
  Do not store rejected candidate bodies as evidence.
- Present Monitor, Collect once, Ignore, and Needs manual access decisions.

8. Explicit evidence-to-profile proposal workflow

Keep the existing **Add context without changing the source** annotation action
passive. Saving an annotation must only save the annotation.

On evidence detail, add an explicit **Propose profile update** action:

- The user selects the evidence and may select an existing annotation or enter
  bounded proposal context.
- Starting the action creates a durable operation and a versioned proposal run.
- AI receives the current company profile, exact selected evidence, and the
  clearly labeled user context. User context guides attention but is not itself
  proof.
- Output is limited to the existing controlled company-profile fields:
  `name`, `websiteUrl`, `legalEntities`, `productUrls`, `socialUrls`, and
  `notes`/Context.
- Every suggestion must cite the selected evidence ID, exact supported excerpt,
  source URL, claim, rationale, and confidence. Deterministic validation rejects
  invented excerpts, unsupported values, unknown fields, invalid operations,
  out-of-company evidence, or URLs outside validation rules.
- Store suggestions as pending and deep-link the completed operation to the
  company profile's review section. Never apply suggestions automatically.
- The reviewer must accept, edit, or reject every pending suggestion. Apply the
  complete decision set atomically with optimistic concurrency, profile
  revision history, and aggregate router feedback.
- Support the CtrlPrint office-location story: evidence can propose legal
  entities and notes about local presence while keeping the distinction between
  observed office/location information and verified legal-entity names.

After the proposal is handled:

- retain the immutable evidence and annotation;
- store separate workflow state such as `reviewed`;
- link accepted/edited profile fields and their resulting profile revision back
  to the evidence and proposal;
- mark the evidence `profile-linked` when at least one applied profile field
  retains that provenance;
- do not archive or hide the evidence merely because review is complete.

Generalize the existing scan-bound suggestion schema cleanly rather than
creating fake scans. Preserve existing scan suggestions and migration history.

9. Learning loop

Record structured, consent-aware outcomes:

- issue occurrence and policy/pipeline versions;
- chosen action and optional bounded user reason;
- retry/replacement/proposal operation;
- success/failure and later usefulness;
- source class, host, redirect pattern, safe error category, provider/model, and
  pipeline version.

Use aggregates only through versioned deterministic policy/routing changes.
Never train implicitly on raw evidence, annotations, or user comments. Preserve
provenance and policy version for every signal.

10. Migration and historical remediation

Create forward-only migrations and update schema/setup scripts. Make migrations
safe for existing local data.

After schema and behavior exist:

- suspend Northstar's source because its company is archived without deleting
  its configuration or history;
- create one current issue per relevant latest historical fault while preserving
  all occurrences;
- retain Tangelo's historical scan rows and link a new repair retry;
- retry unresolved Tangelo/CtrlPrint analyses only after router diagnostics and
  fallback ordering are fixed;
- resolve an issue only after its linked operation succeeds or a user records an
  allowed terminal acknowledgement.

Do not perform paid provider calls, live external collection, or destructive
data remediation from unit tests. Keep remediation idempotent and separately
invokable.

11. Verification

Add or update repository, service, route, and UI tests covering at minimum:

- active/archive filtering, due scans, source suspension and restoration;
- current distinct issue fingerprints and exact filtered deep links;
- canonical/redirect/hash convergence and aliases;
- atomic/idempotent persistence;
- accurate zero-success, partial, blocked, unresolved, failed, and review copy;
- operation creation, stage progress, terminal transitions, stale reconciliation,
  navigation persistence, and multiple active tasks;
- provider error normalization, safe diagnostics, fallback ordering, repair
  eligibility, three total attempts, and unrelated-module retry defaults;
- retry from evidence and superseding analysis versions;
- controlled discovery taxonomy, manifest decisions, promotion gates, and
  rejected-body exclusion;
- passive annotations;
- explicit profile-proposal initiation, evidence/annotation validation, pending
  review, atomic apply, profile revision, reviewed/profile-linked state, and
  evidence-to-profile provenance;
- user-selected archive snapshots, stale/provenance labeling, SSRF safeguards,
  and proof that archive recovery is never automatic.

Use injected fetchers, clocks, IDs, repositories, and AI routers. Tests must not
make live network requests or paid provider calls.

Run and fix the repository's exact relevant commands, including:

- npm test
- npm run lint
- npm run build
- npm run db:local:setup

Start the local app and manually verify the affected screens and flows with
browser automation when available. Verify desktop and narrow responsive layouts,
keyboard interaction, empty data, populated data, archived data, multiple
operations, each issue category, archived-snapshot recovery, and profile
proposal review.

12. Documentation and handoff

Update README.md, docs/competitive-intelligence.md,
docs/ai-reasoning-router.md, environment examples, API/health documentation,
and migration/setup documentation to describe:

- the operational state model and ledger;
- Issue Center counts and resolution semantics;
- active/archive behavior;
- router failure categories and three-total-attempt CI policy;
- discovery and immutable-evidence promotion;
- manual archived-snapshot recovery and provenance;
- passive annotations and explicit profile proposals;
- reviewed/profile-linked workflow metadata;
- truthful scheduler/background-execution limitations.

At handoff report:

- implemented behavior and architecture decisions;
- routes, tables, migrations, APIs/actions, and configuration changes;
- exact verification commands and results;
- historical remediation performed or intentionally left as an idempotent step;
- security/data-integrity safeguards;
- remaining limitations and any genuinely unresolved user decision.

Definition of done

The work is complete only when:

- archived-company data never leaks into active metrics or scheduled work;
- every current issue count opens the exact actionable records it represents;
- every operation has durable progress and a terminal or stale transition;
- retries preserve evidence and history;
- deterministic provider failures reach fallback within a maximum of three total
  Competitive Intelligence attempts;
- Tangelo-style canonical convergence cannot cause duplicate persistence failure;
- archive evidence is collected only through an explicit user-selected snapshot
  recovery with clear provenance and stale labeling;
- ordinary annotations remain passive;
- a reviewed evidence page can explicitly produce evidence-backed, human-reviewed
  profile suggestions and retain links from applied profile fields to immutable
  evidence;
- initial discovery records its decisions and promotes only selected qualified
  material;
- all required tests, lint, build, local schema setup, and manual UI verification
  pass without regressing AI Cost Lab or unrelated modules.
```

