# Context: Evolution Timeline — PRD & implementation prompt

Status: proposed. Source: "Description of the change" + "UI representation" in the market-dossier draft. Decisions D4, D5, D6, D9 resolved 2026-10-19 (see framework).

## Problem

Positioning is a story in time, but PMM OS has no time surface. Events (releases, partnerships, M&A, keynotes, funding, regulation dates) exist only implicitly inside evidence and insights. There is no way to see how each company evolved, in what market context, or what is coming (announced launches, regulation effective dates).

## Goal

A **Context → Evolution timeline** view: one horizontal line per portfolio entity (company or regulator), events as dated points, a "Now" marker, future events supported, and a market-context band. Clicking an event opens a modal with full attributes and evidence provenance. Trends (summary statements about how each entity evolved) sit alongside the timeline, each citing its underlying events.

## Non-goals

- Automatic internet-wide event hunting (events derive from evidence already collected or manually entered).
- Gantt-style dependencies, forecasting, or editing history.
- Regulator *content* analysis beyond event extraction (regulator entity support is scoped to what the timeline needs; D4).

## Functional requirements

### Event entity (D9 decided: first-class rows)

- `ci_events`: entity ID (company or regulator), event date (date or month precision; `date_precision` field), type from a controlled list (`release`, `feature_announcement`, `partnership`, `m_and_a`, `funding`, `event_appearance` {sponsor|keynote|attendee}, `leadership_change`, `pricing_change`, `regulation_published`, `regulation_effective`, `market_event`, `other`), short description (≤140 chars), optional long context, state (`proposed` / `accepted` / `rejected`), and ≥1 evidence citation (evidence ID + exact excerpt) or `manual` origin with a user note.
- Future dates are valid (announcements, effective dates). Timeline does not end at today.
- Events are append-only with corrections as supersessions, consistent with module philosophy.

### Event extraction

- A new structured AI task (same router, module ID, deterministic validation as knowledge candidates): given normalized evidence, propose event candidates with date, precision, type, description, excerpt. Unknown types, uncited dates, or excerpts not present in evidence are rejected deterministically.
- Candidates enter the existing company review queue. D6 decided: **review-first** — only `accepted` events render on the shared timeline by default, with a toggle to show `proposed` in a visually distinct state.
- Manual event entry on company page (date, type, description, optional source URL → collected via the normal boundary when public).

### Regulators (D4)

- Portfolio entities get `kind: company | regulator`. Regulators: no positioning axes, no reviews sources, restricted source classes (newsroom, press releases, official site, public newsletter); they emit events and market-context signals. D5 decided: regulators do not count against the 10-company cap; separate regulator cap of 5.

### Timeline UI

- Route: `/competitive-intelligence/context/timeline` (first screen of a future Context section).
- One swim-lane per entity; own company visually distinct; a separate top band for `market_event` / regulation events ("what the context was as they acted").
- Each point: date + short description; click → modal with full attributes, evidence links, provenance (reuse existing evidence-detail modal patterns per the draft's "look into existing UI elements").
- Horizontal scroll/zoom (window presets: 90 days, 1y, 2y, all); sticky "Now" marker; events outside the visible range accessible by scroll; density collapsing (cluster badge "+n" when events overlap).
- Filters: entity, event type, state (accepted/proposed), window.

### Trends

- Replace "talking points" framing: a Trend is a generated summary statement about an entity's trajectory ("shifted messaging from X to Y across 2026 releases"), citing ≥2 events/signals, confidence-scored, reviewable like insights. Rendered in a side panel; clicking highlights its cited events on the timeline.

## Acceptance criteria

1. A company with accepted events renders one lane with correctly ordered points; month-precision events render distinctly from day-precision.
2. A future regulation-effective event renders right of "Now".
3. Every accepted event's modal resolves to stored evidence or a manual-origin note; no event exists without provenance.
4. Rejecting a proposed event removes it from default view but retains it in history.
5. Timeline excludes archived entities by default; "Show archived" includes them read-only.
6. Extraction with no eligible model yields an honest unresolved state; the timeline still renders manual/previously accepted events.

## Implementation prompt

> Implement the Context Evolution Timeline per this PRD inside Competitive Intelligence. Respect the module's invariants: immutable evidence; controlled vocabularies seeded by migration (event types); AI only through `getServerAiRouter()` with structured output and deterministic validation of every evidence ID, excerpt, date, and type; durable `ci_operations` records for extraction runs; additive forward-only migrations; honest empty/unresolved states. Build in this order: (1) `ci_events` schema + manual entry + lane rendering with Now marker and scroll, (2) regulator entity kind with restricted source classes, (3) AI event-candidate extraction into the existing review queue, (4) market-context band and filters, (5) Trends panel. Test date ordering, precision handling, future events, review-state visibility, archived exclusion, and extraction validation rejections before visual polish.
