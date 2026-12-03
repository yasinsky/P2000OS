# UX flow graph

Generated from `graph.yaml` by `node scripts/ux-review.mjs graph`. Do not edit by hand.

Thick arrows = observed in a session. Dotted red = expected link that isn't there. Slanted box = proposed (to-be) screen.

## Screens and links

```mermaid
flowchart LR
  rail((Rail))
  subgraph Dataset[Dataset]
    dataset["dataset<br/><small>/dataset</small>"]
    dataset_sources["dataset.sources<br/><small>/dataset?tab=sources</small>"]
    dataset_files["dataset.files<br/><small>/dataset?tab=files</small>"]
    dataset_companies["dataset.companies<br/><small>/dataset?tab=companies</small>"]
    dataset_regulators["dataset.regulators<br/><small>/dataset?tab=regulators</small>"]
    company["company<br/><small>/competitive-intelligence/companies/[id]</small>"]
    personas["personas<br/><small>/personas</small>"]
    persona["persona<br/><small>/personas/[id]</small>"]
    persona_new["persona.new<br/><small>/personas/new</small>"]
    persona_sources["persona.sources<br/><small>/personas/sources</small>"]
    discovery["discovery<br/><small>/competitive-intelligence/discovery</small>"]
  end
  subgraph Context[Context]
    company_dossier["company.dossier<br/><small>/competitive-intelligence/companies/[id]?tab=dossier</small>"]
    context_overview["context.overview<br/><small>/context</small>"]
    context_timeline["context.timeline<br/><small>/context?tab=timeline</small>"]
    regulation_summary[/"regulation-summary<br/><small>(missing)</small>"/]
    thinking_point_done[/"thinking-point-done<br/><small>(missing)</small>"/]
    context_dossiers["context.dossiers<br/><small>/context?tab=dossiers</small>"]
    insight["insight<br/><small>/competitive-intelligence/insights/[id]</small>"]
    brief["brief<br/><small>/competitive-intelligence/briefs/[id]</small>"]
    briefing["briefing<br/><small>/competitive-intelligence/companies/[id]/briefing</small>"]
    ci_personas["ci.personas<br/><small>/competitive-intelligence/personas</small>"]
    customer_journey["customer-journey<br/><small>/customer-journey</small>"]
    customer_stories["customer-stories<br/><small>/competitive-intelligence/customer-stories</small>"]
  end
  subgraph Exploration[Exploration]
    exploration_ask_evidence["exploration.ask.evidence<br/><small>/exploration</small>"]
    exploration_evidence["exploration.evidence<br/><small>/exploration?tab=evidence</small>"]
    exploration_signals["exploration.signals<br/><small>/exploration?tab=signals</small>"]
    exploration_statements["exploration.statements<br/><small>/exploration?tab=statements</small>"]
    exploration_ask_regulators["exploration.ask.regulators<br/><small>/exploration?tab=statements&view=regulators</small>"]
    evidence["evidence<br/><small>/competitive-intelligence/evidence/[id]</small>"]
  end
  subgraph Dashboards[Dashboards]
    dashboards["dashboards<br/><small>/dashboards</small>"]
    issues["issues<br/><small>/competitive-intelligence/issues</small>"]
  end
  subgraph Settings[Settings]
    settings["settings<br/><small>/settings</small>"]
    release_notes["release-notes<br/><small>/competitive-intelligence/release-notes</small>"]
  end
  subgraph Onboarding[Onboarding]
    onboarding["onboarding<br/><small>/onboarding</small>"]
  end
  rail --> dataset
  rail --> exploration_evidence
  rail --> context_timeline
  rail --> dashboards
  rail --> settings
  dataset -->|"24×"| company
  company -->|"4×"| discovery
  company -->|"2×"| customer_stories
  company --> briefing
  exploration_evidence -->|"28×"| evidence
  evidence --> exploration_signals
  evidence --> exploration_statements
  evidence --> ci_personas
  insight --> evidence
  context_timeline -->|"5×"| insight
  context_dossiers -->|"3×"| brief
  personas -->|"13×"| persona
  personas -->|"3×"| persona_new
  personas -->|"3×"| persona_sources
  persona --> customer_journey
  dataset_regulators ==>|"Ask about regulators (silent section switch)"| exploration_ask_regulators
  rail ==> dataset_files
  dataset_files ==> dataset_companies
  dataset_companies ==> dataset_sources
  dataset_sources ==> dataset_regulators
  rail ==> exploration_ask_evidence
  exploration_ask_evidence ==> exploration_ask_regulators
  exploration_ask_evidence ==> exploration_evidence
  exploration_evidence ==>|"regulator evidence opens the update in Dataset"| dataset_regulators
  dataset_regulators ==>|"Find timeline candidates"| exploration_statements
  exploration_statements ==>|"unnoticed link"| company
  company ==> context_timeline
  context_timeline ==> exploration_signals
  exploration_signals ==> evidence
  evidence ==>|"Update a persona"| persona
  rail ==> context_overview
  context_overview ==> insight
  insight ==> evidence
  context_overview ==> context_timeline
  context_dossiers ==> company_dossier
  dataset_files -.->|"'Download case study' should start a capture"| discovery
  dataset_companies -.->|"what changed per competitor"| exploration_signals
  exploration_signals -.->|"act on a persona hint"| persona
  insight -.->|"linked directive + summary"| regulation_summary
  context_overview -.->|"thinking point life cycle"| thinking_point_done
  exploration_statements -.->|"confirm candidates landed"| context_timeline
  dashboards -->|"4×"| issues
  issues --> company
  onboarding --> dataset
  settings --> release_notes
  linkStyle 40 stroke:#d33
  linkStyle 41 stroke:#d33
  linkStyle 42 stroke:#d33
  linkStyle 43 stroke:#d33
  linkStyle 44 stroke:#d33
  linkStyle 45 stroke:#d33
```

## Scenarios

### S1-competitor-move

**Job:** A competitor shipped something. What changed and does it matter to us?  
**Insight:** One-paragraph 'so what' I can paste to Slack

```mermaid
flowchart LR
  start((start))
  s0["dataset.files: Looked around: previewed captured files"]
  start --> s0
  style s0 stroke:#d33,stroke-width:2px
  s1["dataset.files: Saw 'Download case study' in a customer story"]
  s0 --> s1
  style s1 stroke:#d33,stroke-width:2px
  s2["dataset.files: Opened an untitled source's Markdown (Workiva homepage)"]
  s1 --> s2
  style s2 stroke:#d33,stroke-width:2px
  s3["dataset.companies: Checked all competitors"]
  s2 --> s3
  style s3 stroke:#d33,stroke-width:2px
  s4["dataset.sources: Scanned the source register"]
  s3 --> s4
  style s4 stroke:#d33,stroke-width:2px
  s5["dataset.sources: Resolved an identity mismatch (Tangelo LinkedIn), then hit Capture"]
  s4 --> s5
  style s5 stroke:#d33,stroke-width:2px
  s6["dataset.sources: Looked for what changed across competitors"]
  s5 --> s6
  style s6 stroke:#d33,stroke-width:2px
  s7["dataset.regulators: Read recent regulator updates (ESMA, 19 Nov)"]
  s6 --> s7
  s8["exploration.ask.regulators: Clicked 'Ask about regulators'"]
  s7 --> s8
  style s8 stroke:#d33,stroke-width:2px
  s9["exploration.ask.evidence: Tried Ask evidence"]
  s8 --> s9
  style s9 stroke:#d33,stroke-width:2px
  s10["exploration.evidence: Opened the ESMA CSRD deadlines evidence"]
  s9 --> s10
  style s10 stroke:#d33,stroke-width:2px
  s11["dataset.regulators: Clicked Find timeline candidates"]
  s10 --> s11
  style s11 stroke:#d33,stroke-width:2px
  s12["exploration.statements: Reviewed timeline candidates"]
  s11 --> s12
  style s12 stroke:#d33,stroke-width:2px
  s13["company: Landed on the ESMA company page by an unnoticed link"]
  s12 --> s13
  style s13 stroke:#d33,stroke-width:2px
  s14["exploration.signals: Browsed signals"]
  s13 --> s14
  style s14 stroke:#d33,stroke-width:2px
  s15["evidence: Opened a signal's evidence"]
  s14 --> s15
  style s15 stroke:#d33,stroke-width:2px
  s16["persona: Tried to update CFO persona from the signal"]
  s15 --> s16
  style s16 stroke:#d33,stroke-width:2px
  s17["context.overview: Read thinking points"]
  s16 --> s17
  style s17 stroke:#d33,stroke-width:2px
  s18["insight: Opened the 'stop the clock' thinking point"]
  s17 --> s18
  s19["context.timeline: Filtered the timeline, reviewed Trends"]
  s18 --> s19
  style s19 stroke:#d33,stroke-width:2px
  s20["company.dossier: Opened and recomposed the Workiva dossier"]
  s19 --> s20
  style s20 stroke:#d33,stroke-width:2px
  s20 --> done(("no insight"))
```

| Step | Friction | Wish | Clip |
|---|---|---|---|
| dataset.files | Web capture with no preview; labels must be picked by hand; metadata guesses weak | Auto-suggest labels from detected themes, one click to remove a wrong one | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0025) |
| dataset.files | No way to act on it | Detected download link becomes a 'capture this next' action feeding discovery | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0259) |
| dataset.files | Raw sales copy is hard to use; no summary of products / personas mentioned |  | [clip](sessions/2026-12-03-S1-competitor-move/session.md#t-0509) |
| dataset.companies | Must compute data age from timestamps; 'Mark as you' and 'Dismiss' on every row; archived section and its Restore / Delete permanently always visible | 'Updated 3 h ago'; one edit (pencil) per row; archived collapsed | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0629) |
| dataset.sources | Crowded bento; capture tool picker unclear (Browserless vs Firecrawl, Browserless known broken); ignored sources sort to the top even after clearing filters |  | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0826) |
| dataset.sources | Unclear what to do with mismatch (edit / hide / delete?); Capture POST /sources/{id}/scan returned 400 with no visible error |  | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-1007) |
| dataset.sources | No cross-competitor 'what's new' view; only option is blind Capture per source |  | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-1131) |
| exploration.ask.regulators | Landed in Exploration without noticing the section change |  | [clip](sessions/2026-12-03-S1-competitor-move/session.md#say-t-1305) |
| exploration.ask.evidence | Double tab row with a banner between; 1,855 excerpts to pick by hand; unclear what toggles do | One chat over all evidence, filtered by free-text criteria, also in Slack | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0156) |
| exploration.evidence | Archive / Dismiss on every row |  | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0549) |
| dataset.regulators | No feedback that anything started; two places for one step |  | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0727) |
| exploration.statements | Proposals default to Irrelevant; matching snippet and AI rationale by hand | A single entry point for this sort of chat | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0926) |
| company | Still unsure whether candidates were added; process log noise; 'completely lost' |  | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1229) |
| exploration.signals | 'Possibly Finland' after confirming; wrong geography from the Dutch page with no manual fix; stock-market noise | Group tags by company area and deprioritise noise | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1458) |
| evidence | 'Untitled source'; produced-signal IDs mean nothing; annotation doesn't feed anything; full-width button |  | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1717) |
| persona | A lot of manual work and guessing before Save for review |  | [clip](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-2025) |
| context.overview | Long list, hard to grasp; no life cycle (done / where it goes); matrix hard to read |  | [clip](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0509) |
| context.timeline | Crowded, unclear what filters remove; 'Summarise for' unclear; left without accept / reject |  | [clip](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0947) |
| company.dossier | 'What is changing now' empty; wall of text without sticky headers; rail says Dataset | Follow the profile grid and highlight what changed and its essence | [clip](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-1421) |

### S2-weekly-scan

**Job:** Monday: what's new across my market since last week?  
**Insight:** Top 3 signals worth a look, with evidence

_Not walked yet._

### S3-battlecard

**Job:** Sales asks for a battlecard against company X  
**Insight:** Brief / briefing I can share

_Not walked yet._

### S4-persona-check

**Job:** Is our persona still right, given new evidence?  
**Insight:** Persona validated or changed, with the evidence that moved it

_Not walked yet._

### S5-first-run

**Job:** New workspace: set up my company and first competitors  
**Insight:** First useful signal within the first session

_Not walked yet._

## Themes

| Theme | Problem | Direction | Evidence |
|---|---|---|---|
| T1-what-changed | No answer to 'what changed across competitors'. The dossier has the section ('6. What is changing now') but it's empty; Sources only offers blind Capture. | A per-competitor 'what changed since you last looked' view fed by accepted events and signals, linked from Companies and the dossier. | S1 p1 11:38, S1 p3 14:21, S1 p3 17:25 |
| T2-one-ask | Ask is split into Ask evidence / Regulators / Questions / Frameworks, with manual source and excerpt picking. | One chat over all evidence with free-text scoping, the same in Slack. | S1 p2 04:46, S1 p2 09:08, S1 p1 13:05 |
| T3-life-cycle | Thinking points, timeline candidates and trends have no visible life cycle: after clicking, the user can't tell whether something was added, where it went or when it's done. | Every reviewable item shows its state and where it lands (e.g. 'Added to timeline ->'), and lists shrink as items are handled. | S1 p2 07:27, S1 p2 12:06, S1 p3 05:09, S1 p3 13:09 |
| T4-noise | Per-row secondary actions (Mark as you, Dismiss, Archive, Restore, Delete permanently), processing logs, full-width buttons and long small copy. | One edit affordance per row, archived items collapsed, logs behind a disclosure, summary-first text with sticky headers. | S1 p1 06:52, S1 p1 07:40, S1 p2 13:10, S1 p2 16:32, S1 p3 16:13 |
| T5-section-identity | Links switch sections silently (Ask about regulators -> Exploration; regulator evidence -> Dataset), and the rail highlights the wrong section (dossier under Dataset). | Every screen belongs to exactly one section; cross-section links say where they go; returning goes back where you came from. | S1 p1 13:05, S1 p2 10:42, S1 p3 18:16 |
| T6-guesswork | Labels, geography, persona links and titles ('Untitled source') are left for the user to guess or fix, with no manual override where the machine is wrong. | Machine suggests (labels from detected themes, persona from signal), one click to accept or remove, manual override on any wrong attribute. | S1 p1 01:08, S1 p2 15:47, S1 p2 20:25 |
| T7-keep | What works and should be kept or promoted. | Detected themes, regulator updates overview, events on the company page (move up), insight page structure, campaign hooks, persona highlight on thinking points. | S1 p1 04:18, S1 p1 12:46, S1 p2 12:29, S1 p3 02:46, S1 p3 07:21, S1 p3 09:30 |
