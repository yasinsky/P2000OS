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
