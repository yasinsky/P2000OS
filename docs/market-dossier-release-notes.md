## Market dossier rail shell

**Status:** implemented on branch `claude/competitive-intelligence-redesign-b85764` ([pull request #54](https://github.com/yasinsky/P2000OS/pull/54)). Deployment is not verified; migrations `0020` and `0021` must be applied to production first.

### What changed
- New left-rail shell with Dataset, Exploration, Context, Regulators, Dashboards and Settings, driven by the Figma Make "Market dossier" wireframe, with light/dark tokens scoped to `.rail-app`.
- Global company scope in the URL (`?scope=`) and a **Self** company (migration `0020`, one at most).
- Settings and Dashboards now hold all model-routing, AI-usage, quota and cost visibility, backed by the existing Cost Lab, router and operations data.
- Companies, Sources, the Email inbox and Personas moved into Dataset; the evidence library and email search into Exploration; insights, briefs and briefing into Context; governance evidence into Regulators with editable impact and status (migration `0021`).
- **Export dossier** exports a deterministic Markdown file from stored data; it uses no AI.
- A header activity pill replaces the sticky task bar on new views.
- Old URLs redirect. Retired: the legacy companies, sources, evidence, search, insights, briefs and briefing list pages, the `/me` page, the temporary identity-bridge routes, unused chart and helper code, and about 370 unused CSS rules.

### Why it was done
The earlier layout followed pipeline objects. The new layout follows the PMM's workflow (collect, explore, interpret, monitor) and keeps operational AI detail out of the work views.

### Not included
Cross-evidence AI chat, positioning map, file upload, a scheduler, an editable monthly budget, and channel/customer-profile filters on Regulators. The overview, stakeholder briefing, persona lens, release notes and Email Intake review/settings/detail pages still use the earlier shell, task bar and (for the email Evidence Copilot) AI cost hint. Company, evidence, insight and brief detail pages and the Issue Center now render in the rail shell with their earlier content styling.

## Files, statements and persona lens

**Status:** implemented on `claude/market-dossier-redesign-review-4ed713`. Migration `0022` (labels) must be applied to production before deploying.

### What changed
- **Dataset → Files** is the default tab: drop `.eml` or `.pdf`, review the converted Markdown, company and labels, then **Add to dataset**. Conversion is deterministic (postal-mime, unpdf); no AI runs during ingestion. Forwarded emails are attributed to the original sender; the company is guessed from the sender's domain, then names, and always confirmed by a person.
- **Needs attention** filter on Files replaces the Issue Center link in the Dataset header. Issue Center remains reachable from Dashboards because stored issue records link to it.
- **Exploration → Statements**: sentence-level excerpts of captured evidence with theme filter, source checklist and **Ask about the evidence** (an AI call that answers only from statements in scope and must cite them). Statements are derived on read, never stored. Sentiment is not shown: there is no labelled set to check a model against yet.
- **Persona lens** selector in Context and Exploration: insights that mention the persona's priorities move up by at most 15 points (the stored score is unchanged); statements that match are listed first. Deterministic; no model call.
- Copy follows the Figma Make file: "Competitors only", "You", "Generate dossier".
- Light theme is the default; dark is opt-in from the rail.

### Not included
`.pptx` conversion, sentiment, positioning map and per-regulator scan cadence.
