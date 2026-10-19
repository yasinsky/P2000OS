# Onboarding: Own company first — PRD & implementation prompt

Status: proposed. Source: "User Onboarding flow" section of the market-dossier draft; resolves the `(work out a quick way to scan online for competitors…)` instruction. Decisions D4, D5 resolved 2026-10-19 (see framework): regulator entity kind; separate regulator cap of 5.

## Problem

The module today assumes the user knows which companies and sources to add. A new workspace starts empty with no guided path, and nothing establishes the **own company** as the reference point that competitor analysis is measured against. Competitor discovery is manual. The payoff of setup (seeing your market in Context) arrives late or never.

## Goal

A guided first-run flow: **Own company → source availability scan → competitor discovery → validation → first Context view.** Onboarding succeeds when a validated slice of market reality exists and Events render on the timeline.

## Non-goals

- Fully automatic setup (every AI suggestion stays reviewable; user confirms companies and sources).
- Social-API crawling, authenticated sources (existing unsupported states stand).
- Regulator auto-discovery (manual add in v1; D4 entity kind must exist first or ship with the timeline PRD).

## Functional requirements

### Step 1 — Add Own company

- One input accepting a name **or** a website URL. Given one, resolve the other: URL → fetch homepage via the existing bounded collector and extract the name; name → bounded search-grounded lookup (existing OpenAI/Tavily paths) proposing candidate websites for the user to confirm. Never auto-confirm identity.
- Portfolio entity gains `is_own_company` (exactly one). Own company runs the same pipeline as competitors — its self-description signals are what competitor claims get contrasted against.

### Step 2 — Source availability scan

- Reuse the existing initial-scan discovery stages (homepage validation → source discovery → candidate qualification). Present results as a **source-class checklist** per the draft, each class marked found / not found / needs adapter / blocked:
  - website: product pages (capabilities), release notes (delivery history, 1–2y back), mission/vision (promise), vertical/persona pages (who they sell to);
  - support/documentation site (how the product works);
  - newsroom/press releases; LinkedIn page (detected, not crawled); review sites (G2, Trustpilot, Sourceforge); video channels (YouTube/Vimeo — detected; transcript adapter is future work); public newsletter.
- Per class, the user chooses Monitor / Collect once / Ignore / Needs manual access (existing manifest decisions). Unavailable classes appear in dossier Open gaps.

### Step 3 — Competitor discovery (the resolved AI instruction)

Bounded, provider-backed, suggestion-only:

1. **Review-site comparison mining** — bounded queries against configured search providers: `"{own} alternatives"`, `"{own} vs"`, `site:g2.com {own}`, and equivalents for Trustpilot/Sourceforge/Capterra. Competitor names are extracted from result titles/snippets and any collectable public comparison pages (normal collection boundary; robots respected).
2. **Business-database lookup** — if a provider is configured (e.g., Crunchbase-style "similar companies"), use it; otherwise skip silently.
3. **Own-site mining** — the own company's comparison/alternative pages, if any.
- Each candidate: name, proposed website, discovery method, occurrence count across methods (corroboration), and source citations. Deduplicate by normalized domain.
- UI: ranked candidate list with Add / Ignore. Adding runs the normal Add & scan path. Manual add always available. Ignored candidates are retained (discovery feedback).
- Cap suggestions at 15; respect the 10-active-company portfolio limit with a clear message (regulators sit outside it under their own cap of 5 — D5 decided).

### Step 4 — Per-company validation

- Each added competitor gets the same Step 2 checklist. A compact setup dashboard shows companies × source classes with states, so coverage gaps are visible at a glance (this is the seed of the dossier source register).

### Step 5 — Contextualize

- Closing screen: Evolution timeline with whatever accepted/manual events exist, positioning map placeholder until axes have data, and first Trends when ≥2 companies have accepted material. Framing per the draft: talking points are presented as **Trends** — summary statements about how each company evolved, each citing events/signals.
- Onboarding checklist persists on the hub until completed: own company ✓, ≥1 source class monitored ✓, ≥2 competitors ✓, first scan reviewed ✓, timeline has ≥1 event ✓.

### Storage note (draft's open question)

Current structure already covers companies/sources/evidence. Additions: `is_own_company`, entity `kind` (timeline PRD), discovery-candidate retention in existing manifest tables. No retention-policy change required for onboarding; retention remains append-only with archive semantics.

## Acceptance criteria

1. Entering only a website yields a confirmed own company with a populated name, never an unconfirmed auto-save.
2. Discovery produces candidates with method + citations; a candidate never becomes a company without explicit Add.
3. Search-provider-absent deployments degrade honestly: manual competitor add, no fake suggestions.
4. The checklist dashboard reflects real manifest states; "needs manual access" items link to instructions.
5. Re-running onboarding on a populated workspace is idempotent — it resumes the checklist, duplicates nothing.
6. All discovery queries are bounded and logged to Cost Lab telemetry like existing search-grounded discovery.

## Implementation prompt

> Implement the Own-company-first onboarding flow per this PRD. Reuse, do not duplicate: the bounded collector and its SSRF/robots/redirect/content-type boundary; initial-scan discovery stages and manifest decisions; search-grounded discovery with retained citations and Cost Lab telemetry; Add & scan. Constraints: suggestion-only AI with explicit user confirmation for identity and additions; durable operations; honest degradation without configured providers; additive migrations (`is_own_company`, candidate retention); bounded query counts with telemetry. Build order: (1) own-company resolution, (2) source-class checklist over existing manifests, (3) competitor discovery with review-site mining, (4) setup dashboard, (5) contextualize step wiring to the timeline. Test identity confirmation, dedup by domain, provider-absent degradation, portfolio-cap handling, and idempotent resume.
