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
  subgraph Exploration[Exploration]
    exploration_evidence["exploration.evidence<br/><small>/exploration?tab=evidence</small>"]
    exploration_signals["exploration.signals<br/><small>/exploration?tab=signals</small>"]
    exploration_statements["exploration.statements<br/><small>/exploration?tab=statements</small>"]
    exploration_ask_regulators["exploration.ask.regulators<br/><small>/exploration?tab=statements&view=regulators</small>"]
    evidence["evidence<br/><small>/competitive-intelligence/evidence/[id]</small>"]
  end
  subgraph Context[Context]
    context_timeline["context.timeline<br/><small>/context?tab=timeline</small>"]
    context_dossiers["context.dossiers<br/><small>/context?tab=dossiers</small>"]
    insight["insight<br/><small>/competitive-intelligence/insights/[id]</small>"]
    brief["brief<br/><small>/competitive-intelligence/briefs/[id]</small>"]
    briefing["briefing<br/><small>/competitive-intelligence/companies/[id]/briefing</small>"]
    ci_personas["ci.personas<br/><small>/competitive-intelligence/personas</small>"]
    customer_journey["customer-journey<br/><small>/customer-journey</small>"]
    customer_stories["customer-stories<br/><small>/competitive-intelligence/customer-stories</small>"]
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
  dataset -->|24×| company
  company -->|4×| discovery
  company -->|2×| customer_stories
  company --> briefing
  exploration_evidence -->|28×| evidence
  evidence --> exploration_signals
  evidence --> exploration_statements
  evidence --> ci_personas
  insight --> evidence
  context_timeline -->|5×| insight
  context_dossiers -->|3×| brief
  personas -->|13×| persona
  personas -->|3×| persona_new
  personas -->|3×| persona_sources
  persona --> customer_journey
  dataset_regulators ==>|Ask about regulators (silent section switch)| exploration_ask_regulators
  rail ==> dataset_files
  dataset_files ==> dataset_companies
  dataset_companies ==> dataset_sources
  dataset_sources ==> dataset_regulators
  dataset_files -.->|'Download case study' should start a capture| discovery
  dataset_companies -.->|what changed per competitor| exploration_signals
  dashboards -->|4×| issues
  issues --> company
  onboarding --> dataset
  settings --> release_notes
  linkStyle 25 stroke:#d33
  linkStyle 26 stroke:#d33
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
  s8 --> done(("no insight"))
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
