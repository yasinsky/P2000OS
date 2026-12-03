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
  dataset_regulators --> exploration_statements
  dashboards -->|4×| issues
  issues --> company
  onboarding --> dataset
  settings --> release_notes
```

## Scenarios

### S1-competitor-move

**Job:** A competitor shipped something. What changed and does it matter to us?  
**Insight:** One-paragraph 'so what' I can paste to Slack

_Not walked yet._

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
