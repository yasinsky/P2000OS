# PMM OS: requirements evaluation and improvement plan

Date: 1 November 2026. Baseline: `main` at b541899 and production (`app.pmm.zone`), read-only click-through.

## Verdict

PMM OS has most of the parts your spec asks for, but the Library is close to empty: 44 evidence items and 555 statements have produced **0 insights, 0 accepted events and 0 trends**. Only 7 sources are configured, 6 of them on your own company, and all three regulators have scanning Off.

The main problem is not missing features. Every step waits for a click, nothing refreshes competitors, and discovery is noisy. So this plan mostly rewires what exists. Almost all new surface is the assistant work in Phase 4.

## Decisions from the interview

| Topic | Decision |
| --- | --- |
| Filing | AI files on arrival, labelled unreviewed. You correct, and only flagged items need review. |
| Refresh | Weekly, under $10 a month in total, with a one-time 12-18 month backfill per company |
| Retire | Statement sentiment, positioning map, sentence-level Statements screen |
| Keep | Journey stages and crosswalk (not selected for removal) |
| First AI capability | Gap check against your own company |
| Scraping | Polite by default. You can approve a stronger mode per host, logged, accepting the terms-of-use risk. |
| Providers | Show remaining credits and add one free-tier LLM |
| Users | Only you. You ask and paste, so no audience brief templates, roles or sharing. |
| Relevance | AI suggests direct/background/noise on features and regulation candidates. You decide. |

## Requirements scorecard

| Requirement | Status | What's there today |
| --- | --- | --- |
| Library of companies, one marked "You" | Met | Vicosight is Self, treated like other companies |
| Collect once: description, products, main features | Partial | Profile scan works. No feature entity. |
| 12-18 month backfill | Missing | Only manual release-notes import. Feed parser exists, unused for this. |
| Periodic refresh and history | Missing for competitors | `scanDueSources` exists, but the cron only calls regulators |
| Release notes, press, blogs | Partial | Source classes exist, few are configured, classes are mislabelled |
| LinkedIn | Partial | Search snippets only (up to 8), and Vicosight's last check failed. No 18-month history is possible this way. |
| Industry events | Partial | Event type exists. No company has an events source found. |
| Hiring updates | Missing | Only a topic label. No source class or event type. |
| Manual upload .eml/.pdf/.md | Partial | `.eml`, `.pdf`, `.pptx` in Files. `.md` only through the release-notes import. |
| Forward to inbound email | Met | Capture, review and import work. Two "(no subject)" arrivals are waiting for review. |
| Annotations improve analysis | Missing | Annotations are not used by analysis, Signal extraction or chat |
| AI follow-up questions | Missing | None |
| Onboarding baseline | Partial | Flow is complete but ends at an empty Context. Personas, regulations and regions aren't identified. |
| Regulator scope from competitor positioning | Missing | Regulators are added by hand. Your own content mentions ESEF, CSRD, IFRS 18, SBR and UKSEF, but only EFRAG, ESMA and the Commission are tracked. |
| Regulatory updates from official sources | Partial | Candidates include JD Supra, Ropes & Gray and Sphera |
| Norms, consultations, trends | Partial | Mandatory/Guidance/Consultation/Informational types exist. Trends need 3 accepted events. |
| Critical regulatory attributes | Partial | Fields exist (jurisdiction, applicability, effective date, type). No automatic filling, and no "what should change". |
| Personas defined by four dimensions | Partial | Buying role exists. Socio-economic summary, business priorities and JTBD aren't structured. |
| Persona connected to messaging and regulation | Missing | Lens is term matching only |
| Direct/background/noise overlap | Missing | No such concept |
| User input improves AI | Missing | Answers your doubt: feedback is recorded and reported in Dashboards, but doesn't change extraction |
| AI spend by task and company | Partial | Top 10 workflows only. No company total. Many shared tasks show "Company not linked". |
| Budget | Missing | Monthly budget "Not configured" and read-only. Only per-task quotas. |
| Free-tier and backup visibility | Missing | Two providers. No credit view for Tavily, Firecrawl or Browserless. |
| Gap assistant | Partial | Coverage grid and manual gap search exist, with no own-company comparison |
| Narrative over time | Partial | Trends and Timeline, blocked by 0 events |
| SWOT and frameworks | Missing | Dossier composition can host them |
| Conversational data quality | Partial | Two cited chats exist, and neither asks you anything |

## Data problems seen in production

- **Wrong-company candidates.** Of 209 discovered candidates across all organisations, Tangelo's include fruit shops, Publix, quantum chemistry and a games company. Reportl's includes Lenovo and Investopedia.
- **Mislabelled sources.** Lucanet's company-news page is "corporate website", so Coverage says Newsroom "Not found". A PR Newswire release is labelled "release notes".
- **Junk Statements.** "There are no suggestions because the search field is empty", PDF contents lines, and repeated site navigation.
- **Bad regulator titles.** Updates are titled with the chat question ("Official-channel search: Which consultations...").
- **Blocked briefs.** Workiva has 14 accepted Signals, but a brief still needs "at least one completed evidence-backed insight".
- **Test data in the Library.** "[PMM OS verification] Pricing tier test email" is live evidence.
- **Copy.** The header says "Market dossier", and "Archived companys" is misspelled.

## Plan

Each phase ships on its own. Phases 0-2 come first because the assistant in Phase 4 needs real data. New migrations start at `0038`; check `drizzle/` before numbering.

### Phase 0: clean the data

Fixes existing behaviour, with no new features.

1. Require a confirmed company domain or identity match before a candidate is kept, and auto-ignore the rest (`recognition.ts`, `source-discovery.ts`).
2. Fix source classification for news, press and third-party sites, so Coverage is accurate.
3. Limit regulator sources to the official domain. Keep commentary sites as separate background material.
4. Filter navigation text, UI strings and contents lines out of Statements (`statements.ts`).
5. Title regulatory updates from the page, not the question.
6. Accept `.md` in the main Files upload.
7. Remove test evidence. Fix copy.

### Phase 1: AI files, you correct

1. **Enforced monthly cap, first.** Make the monthly budget editable in Settings. It covers AI and search, and when reached the router and collection stop and tell you. This must ship before anything runs automatically.
2. On new evidence, run Signal and event extraction automatically and store results as "AI, unreviewed".
3. Context and Timeline show unreviewed items, marked as such. This replaces today's "accepted only" default.
4. One review queue holds only flagged items: significant or low-confidence. Reuse `review-queue`.
5. Drop Insights as a separate step. Thinking points and campaign hooks read from Signals and events, and brief readiness stops requiring an insight.
6. Retire the three screens you chose: hide sentiment and stop its calls, remove the positioning map from Context, and move the Statements list under Evidence. Statements stay as citations. Keep tables and data, no destructive migration.

### Phase 2: refresh and backfill

1. Call `scanDueSources` from the weekly cron, alongside regulators. Turn regulator scans on at the same cadence.
2. Replace "Collect once" vs "Selected" guesswork with defaults by class: profile pages once; release notes, news, blog, LinkedIn, events and careers recurring.
3. Backfill once per source using the feed and sitemap adapter, limited to 18 months by publication date, with a cost estimate before it runs.
4. Add one source class (`careers`). Hiring events use the existing `other` type: a new type would mean rebuilding `ci_events` for its CHECK constraint.
5. Keep LinkedIn as snippets. For older posts, use manual upload, and show that limit in Coverage rather than implying full history.
6. Per-host override: add a stronger-capture toggle to the existing `ci_host_access` ladder. Default off, set per named host, logged, and with an expiry. It must not apply to regulators, who don't need it. Today's ladder re-checks robots at every level, so the override needs an explicit code path and a test.

### Phase 3: knowledge model

1. **Features and relevance.** Store features as company knowledge items, per product where the source is structured, with direct/background/noise. AI suggests, you change. Noise is excluded from analysis.
2. **Regulation candidates.** Extract named regulations from competitor and own Signals and list them as candidates. One click adds one, reusing `categories` on updates rather than a new entity. It links Products, Features and Norms through the existing Signal relations.
3. **Regulatory attributes.** AI fills jurisdiction, company types, applicability, effective date and practical change. Add one "what should change" field. An effective date must still come from a cited excerpt.
4. **Personas.** Add socio-economic summary, business priorities and optional JTBD as knowledge block topics, with no schema change. AI suggests Signal-to-persona links, which replaces term matching.
5. **Learning.** Pass annotations and your recent corrections for that company and host into extraction and chat prompts. Show a count of how many past corrections shaped a result, so you can see whether it's working.
6. **Onboarding.** Finish by proposing Personas, Regulations and Regions from the baseline data, and start the backfill.

### Phase 4: assistant

Build in your order. All of it lives in one panel, merging the evidence and regulator chats rather than adding a third.

1. **Gap check.** Compare Self with each competitor by source class, content type and period. List what's missing, with a research question each, and hand off to the existing gap search.
2. **Questions for you.** When extraction is unsure, or a gap can't be researched, it asks one question. Answers are saved as annotations.
3. **Narrative.** Extend Trends with dominant themes, regional signals, regulatory links and events over time.
4. **Frameworks.** Add SWOT and a two-axis quadrant as templates in dossier composition, over a chosen subset, citing evidence and marking gaps. Call it a "two-axis quadrant", not a Gartner Magic Quadrant, since that name is Gartner's and the output isn't theirs.

### Phase 5: spend visibility

Budget enforcement is already in Phase 1. Phase 5 is the rest.

1. Dashboards totals by company and by task, including search and capture costs. Link shared tasks to companies where possible.
2. Credit view for Tavily, Firecrawl and Browserless: live balance where the provider exposes one, otherwise usage against the plan allowance you enter.
3. Add one free-tier LLM adapter for economy extraction, with an order of use in Settings. **Public web evidence only.** Free tiers may keep or train on inputs, so captured emails and uploads stay on the confidential route.

## Not doing

- No team roles, sharing or audience brief templates. Hide the stakeholder briefing page once chat covers it.
- No rotation across several free LLMs.
- No separate Regulation entity, no separate Feature tables, no third chat.
- No full LinkedIn collection.

## Risks

- **Automatic filing lets errors reach Context.** The "unreviewed" label and the citations are the safeguard, so they must stay visible in anything you paste.
- **Per-host override.** Many sites' terms prohibit this. You accepted that risk per host; it's worth a legal check before relying on it for a company output.
- **$10 cap.** Current spend is $0.36 per month, but with almost no automation. Backfill and search credits are the unknown, so Phase 2 must show estimates, and the cap may need a one-time raise for backfill.

## Not checked

Read-only pass: no AI, scan or capture action was run. Not opened: Dashboards Routing, Operations and Policy review tabs (the URL I used didn't switch tab), Timeline as its own tab, persona detail, Issue Center and the one open issue, and regulator update detail. How many attribute fields are actually filled on regulator updates still needs checking at the start of Phase 3. File conversion already reads the original sender and date from forwarded emails.
