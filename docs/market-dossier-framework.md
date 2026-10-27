# Market Dossier framework

**Current implementation pointer (26 October 2026):** this document preserves design vocabulary/decisions, not a current navigation or release inventory. The [A01-A14 summary](ui-ux-implementation-summary-2026-10-26.md) supersedes separate Regulators navigation and aggregate market-dossier export; regulatory context is distributed from Dataset. Journey/content stages remain distinct with an inspectable crosswalk, and positioning uses confirmed reset rather than axis-pair history.

Refined from the working draft "Market dossier questions" (Google Doc, 2026-10). This version resolves the inline `(to AI …)` instructions, aligns terms with the existing Competitive Intelligence module, and flags decisions that need a human call. Decisions are numbered `D1…D9` and collected at the end.

## Why this exists (PMM framing)

Competitive analysis in PMM OS is the connective tissue between Product, Sales, Account Management, lead-gen marketing, and Support. Each function asks the same market a different question:

| Function | What they need from the dossier |
| --- | --- |
| Product | Capability deltas, roadmap signals, where competitors invest |
| Sales | How the competitor promises, to whom, and where that promise breaks |
| Account Management / CS | Renewal-threat signals, competitor expansion motions, service comparisons |
| Lead-gen marketing | The problem language competitors use, channels they occupy, trends to ride |
| Support | How the competing product actually works (docs, support site), migration friction |

Positioning is a story told in a market context at a particular time, shaped by economic, political, regulatory, and environmental factors. The dossier therefore always separates **what a company did** (events), **what it claims** (signals from its own media), **what others say** (third-party signals), and **what surrounded it** (market context: regulation, macro events). The Context/Evolution-timeline change exists to make that time dimension visible.

Two standing goals:

1. **Base knowledge**: a stable, versioned summary of who each competitor is, what the product does and *how it works*.
2. **Source register**: the validated, graded list of information sources per company, so future competitive content starts from known-good references instead of fresh searching.

## Vocabulary (refined)

Terms map onto existing PMM OS constructs wherever one exists. New concepts are marked.

- **Data point** — one immutable piece of evidence (a page version, a PDF, an .eml). Time-bound; may have versions. *Maps to `ci_evidence` (versions via `previousEvidenceId`).* The draft's definition stands; "data point" and "evidence" are synonyms, with "evidence" the system term.
- **Signal** *(new, formalized)* — a natural-language statement extracted from evidence that becomes meaningful through context: it links a claim to at least one of — a company, a role/persona (CFO, CTO…), a market segment, a geography, a time, or a buying-cycle stage. A statement without such links is just text; the links are what make it usable by other modules (Personas, briefs). *Implementation: a knowledge-candidate-like object with typed context relations; see the Signals PRD.*
- **Event** *(new entity)* — anything placeable on a time axis: release, partnership, M&A, funding, keynote, event sponsorship, regulation effective date. Events may be in the future (announcements, regulation deadlines). *Implementation: see the Evolution Timeline PRD.*
- **Trend** *(new, replaces "talking points")* — a summary statement about how a company or the market evolved, derived from multiple events/signals over time. Trends are generated interpretations and always cite the events/signals beneath them.
- **Data source** — a monitored or one-off origin of evidence. *Maps to `ci_sources` + the controlled source classes (corporate website, product documentation, blog, release notes, newsroom, press-release service, LinkedIn, YouTube, podcast transcript, business database, web archive, public newsletter, event website).*
- **Context** — the product surface where companies are compared against market reality: evolution timeline, positioning map, matrix.

### Source credibility grading (replaces the three informal tiers)

The draft split sources into "own media / credible third-party / unknown credibility". Use a two-axis grade adapted from the NATO Admiralty system (source reliability × information credibility), because one label can't express "reliable source, self-interested claim":

**Axis 1 — Source reliability (who publishes):**
- `A` Official record (regulator filings, registries, standards bodies)
- `B` Structured third party (G2, Trustpilot, Sourceforge, analyst reports, established trade press)
- `C` Company-owned media (website, release notes, docs, newsroom, LinkedIn page, newsletter)
- `D` Affiliated individuals (employee/executive posts, conference talks)
- `E` Unverified public (Reddit, X/Twitter, Threads, forums)

**Axis 2 — Claim type (what kind of statement):**
- `1` Verifiable fact (dates, versions, prices published, legal entities)
- `2` Self-description (promises, positioning, "we are the leader in…")
- `3` Third-party experience (reviews, win/loss anecdotes)
- `4` Opinion/speculation

A grade like `C2` ("company self-description") is not *bad* — for positioning analysis, competitor self-description is exactly the object of study. The grade tells downstream consumers how to treat the statement: `C2` feeds "what they promise", never "what the product verifiably does". Note: company-owned media is graded **C** for reliability about reality but is the *primary* source for claims about intent — the grade governs interpretation, not collection priority.

**D1 decided:** two-axis grading adopted; grades default deterministically per source class with manual override per source.

## Guiding questions (refined)

Reorganized so every question names its sources and its output. "X months" defaults to **12 months** for base knowledge, **90 days** for "what's changing" (aligns with the existing brief readiness gate). **D2 decided.**

1. **What have they delivered?** — release notes, changelog, product blog, docs diffs → Events (type: release) + capability signals. *Audience: Product, Support.*
2. **What do they promise, how, and to whom?** — homepage, product pages, mission/vision, vertical pages, ad language → positioning signals (`C2`), persona targets. *Audience: lead-gen, Sales.*
3. **What are the key capabilities they talk about?** — product pages, docs, demo videos → capability signals; feeds the positioning axes. *Audience: Product, Sales (SE-type questions).*
4. **How does the product actually work?** — support site, documentation, tutorial videos (transcripts), community questions → mechanism knowledge (`B/C1`). This is the "secure the knowledge about how their product works" goal and the hardest to reconstruct later; capture early. *Audience: Support, AM, SE.*
5. **What are the market trends and challenges?** — trade press, analyst notes, regulator announcements, event agendas → market-context events + Trends. *Audience: everyone; the narrative backdrop.*
6. **Public presence (1–2 years)** — who speaks for them, where, about what; media reactions; event participation (sponsor vs keynote; topic; co-attendees; replay links) → Events (type: appearance) + spokesperson map. *Audience: lead-gen, leadership.*
7. **How do competing products differ?** — synthesis over 1–6 → positioning map/matrix in Context.

### Positioning axes (resolves the first `(to AI …)`)

Default axes for the Context positioning map, chosen because they are evidence-derivable from public sources and discriminate in most B2B SaaS markets:

1. **Breadth of offering** — point solution ↔ platform/suite (derived from product-page structure, number of distinct product lines).
2. **Target buyer weight** — SMB/self-serve ↔ enterprise/sales-led (derived from pricing model visibility, compliance/security page depth, persona pages, review-site segment mix).
3. *(optional third)* **Delivery/engagement model** — self-serve product ↔ service-wrapped (derived from onboarding/services pages, partner programs).

Price was deliberately **not** made a default axis: public price data is missing or non-comparable for most sales-led B2B products; it becomes an axis only when ≥70% of portfolio companies have comparable public pricing.

**How alternative axis values are identified:** axis candidates come from the factors competitors themselves emphasize. Mechanism: count signal frequency per controlled taxonomy category across the portfolio in the active window; any category where (a) ≥3 companies have signals and (b) companies *differ* (variance in stance, not just presence) becomes a candidate axis, suggested to the user with its supporting signal counts. The user picks axes; the system never silently swaps them. Axis positions are AI-scored per company from cited signals, 0–100 with confidence, reviewable like knowledge candidates. **D3 decided.**

### Buying-cycle stages (resolves the second `(to AI …)`)

The draft's "problem awareness, searching for solution, identifying technical requirements…" extended into a full lifecycle. Pre-sale stages follow Gartner's six B2B buying jobs; post-sale stages added because AM/CS are dossier consumers:

| # | Stage | A data point indicates this stage when it… |
| --- | --- | --- |
| 1 | Problem identification | names a pain/cost without naming solutions ("the hidden cost of…") |
| 2 | Solution exploration | frames categories/approaches ("ways to solve…", "what is [category]") |
| 3 | Requirements building | lists criteria, checklists, RFP templates, "questions to ask a vendor" |
| 4 | Supplier selection | compares vendors, "X vs Y", "alternatives to", case studies, ROI claims |
| 5 | Validation & consensus | security/compliance pages, references, analyst badges, exec-facing content |
| 6 | Purchase & onboarding | pricing/packaging, implementation guides, migration tooling |
| 7 | Adoption & use | support articles, tutorials, release notes, community answers |
| 8 | Renewal & expansion | upsell/cross-sell announcements, customer-success stories, loyalty programs |

Classification is a second, separate dimension on evidence/signals next to the topical taxonomy (a release note is topic=Product *and* stage=7). Where a competitor concentrates content tells you which stage of the funnel they are fighting for — a positioning insight in itself.

## Data problems (answered)

1. **Sufficiency** — extend the brief-style deterministic readiness gate to every generated artifact. A dossier section renders only when its named prerequisites exist (e.g., "How it works" needs ≥2 distinct `1`-type evidence items from docs/support classes); otherwise the section states exactly what is missing. Never render a confident-looking section from thin evidence.
2. **Noise filtering** — layered: exact-hash dedup (exists) → near-duplicate/boilerplate detection (planned extension) → *repetition collapsing*: the same claim restated across many data points is ONE signal with N occurrences; occurrence count becomes corroboration, raising confidence instead of multiplying rows. Insignificance is handled by the existing ranking threshold.
3. **Stage indication** — the stage table above; deterministic keyword/pattern prior + AI classification with citation, user-correctable like taxonomy corrections.
4. **Confidence feedback loop** — extend the existing bounded learning loop: corrections (stage, grade, signal accept/edit/reject) are recorded as structured feedback events with policy versions; aggregated by pattern (source class, host, claim type); applied only through versioned deterministic policy changes or the router feedback channel. Never silent self-modification, never training on raw evidence.

## Decisions (resolved 2026-10-19 unless marked open)

- **D1 — Decided:** adopt the two-axis source grades; deterministic defaults per source class with manual override per source.
- **D2 — Decided:** 12 months base knowledge / 90 days "what's changing".
- **D3 — Decided:** default positioning axes are breadth of offering and target buyer weight, with delivery model optional; price becomes an axis only when comparable public pricing covers >=70% of the portfolio.
- **D4 — Decided:** regulators are a portfolio entity kind (`company | regulator`) with restricted source classes and no competitor semantics.
- **D5 — Decided:** regulators do not count against the 10-active-company cap; they get a separate cap of 5.
- **D6 — Decided:** review-first — only accepted events render on the shared timeline by default.
- **D7 — Decided:** reuse evidence workflow state: mark contributing evidence `processed`, linked to what it produced.
- **D8 — OPEN:** role-based dossier views. Clarification: this is distinct from the Personas module. Personas model external buyers in the market (who competitors and we sell to). D8 is about internal consumers of the dossier — own Product / Sales / AM / Support colleagues — seeing a filtered rendering of the same dossier. No decision yet; v1 proceeds unblocked by tagging sections with intended audience, which costs little and commits to nothing.
- **D9 — Decided:** events are first-class rows (`ci_events`), not computed on the fly.

## Related PRD-prompts

- `company-dossier-prd-prompt.md` — base-knowledge dossier + source register
- `context-evolution-timeline-prd-prompt.md` — the timeline change
- `onboarding-own-company-first-prd-prompt.md` — onboarding flow + competitor discovery
- `signals-stage-and-confidence-prd-prompt.md` — signal layer, stage classification, noise, feedback loop
