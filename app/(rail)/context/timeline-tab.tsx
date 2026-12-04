import { localViewHref, returnLabel } from "../../../lib/working-context";
import Link from "next/link";
import { TimelineCanvas } from "../../../components/rail/timeline/timeline-canvas";
import type { TrendCompany } from "../../../components/rail/timeline/trends-panel";
import { Card, EmptyState, Unavailable } from "../../../components/rail/primitives";
import { CI_EVENT_TYPES, CI_EVENT_TYPE_LABELS, type CiEvent } from "../../../lib/competitive-intelligence/events";
import { NarrativeCard } from "../../../components/rail/timeline/narrative-card";
import { RhythmCard, type RhythmCompany } from "../../../components/rail/timeline/rhythm-card";
import { companyCadence } from "../../../lib/competitive-intelligence/company-cadence";
import { isAutoFiled } from "../../../lib/competitive-intelligence/auto-filing";
import { buildNarrative } from "../../../lib/competitive-intelligence/narrative";
import { getEventRepository, type CiTrend } from "../../../lib/competitive-intelligence/events-repository";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import {
  TIMELINE_WINDOWS,
  TIMELINE_WINDOW_LABELS,
  buildTimelineLayout,
  parseTimelineFilters,
  timelineHref,
  type TimelineCompany,
  type TimelineEvidenceItem,
  type TimelineSignalItem,
  type TimelineStageItem,
} from "../../../lib/competitive-intelligence/timeline";
import { logFailure } from "../../../lib/monitoring";
import { knowledgeCompanyIds, toScopeCompany } from "../../../lib/scope";
import { MarketContextControl } from "../../../components/rail/market-context-control";

type Params = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const chip = (on: boolean) => `rounded-full px-3 py-1 text-xs ${on ? "bg-brand-tint font-medium text-brand-ink" : "bg-subtle text-ink-muted hover:text-ink"}`;

/**
 * Context → Timeline (PRD B). Lanes for the companies in scope (Self first), the
 * market band with regulators' events and market-type events, filters in the URL.
 * Events are read from stored rows only; no model is called to render this page.
 */
/** Up to 200 recent filed Signals; missing tables only lose the card, not the timeline. */
async function repositoryNarrative(companyIds: string[], events: CiEvent[]) {
  try {
    const signals = await getCiRepository().signals.listSignals({ companyIds, limit: 200 });
    return buildNarrative({
      signals: signals.map((signal) => ({ ...signal, unreviewed: isAutoFiled(signal) })),
      events: events.filter((event) => event.state === "accepted" && !event.supersededById),
    });
  } catch (error) {
    logFailure("page", "context.timeline.narrative", error);
    return null;
  }
}

/** Publishing rhythm per company in scope; a company whose dates cannot be read is left out, not the card. */
async function repositoryRhythm(companies: TimelineCompany[], now: Date): Promise<RhythmCompany[]> {
  const repository = getCiRepository();
  const rows = await Promise.all(companies
    .filter((company) => company.category !== "industry_governance" && !company.archived)
    .map(async (company) => {
      try {
        const rhythm = companyCadence(await repository.listPublishingRows(company.id), now);
        return { id: company.id, name: company.name, isSelf: company.isSelf, rhythm };
      } catch (error) {
        logFailure("page", "context.timeline.rhythm", error);
        return null;
      }
    }));
  const order = { silent: 0, burst: 1, regular: 2, insufficient: 3 } as const;
  return rows.filter((row): row is RhythmCompany => row !== null)
    .sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || order[a.rhythm.company.status] - order[b.rhythm.company.status] || a.name.localeCompare(b.name));
}

export async function TimelineTab({ params }: { params: Params }) {
  const filters = parseTimelineFilters(params);
  const scope = single(params.scope) ?? null;
  const now = new Date();
  let loaded: { companies: TimelineCompany[]; events: CiEvent[]; trends: CiTrend[]; evidence: TimelineEvidenceItem[]; signals: TimelineSignalItem[]; stageItems: TimelineStageItem[] } | null = null;
  try {
    const repository = getCiRepository();
    const all = await repository.listCompanies({ includeArchived: filters.showArchived });
    const inScope = new Set(knowledgeCompanyIds(scope, all.map(toScopeCompany), filters.marketContext));
    const companies = all.filter((company) => inScope.has(company.id));
    const ids = companies.map((company) => company.id);
    const eventRepository = getEventRepository();
    const [events, trends, evidence] = await Promise.all([
      eventRepository.listEvents({ companyIds: ids, states: ["accepted", "proposed"], includeArchived: filters.showArchived, evidenceId: filters.source }),
      eventRepository.listTrends({ companyIds: ids, states: ["proposed", "accepted"], includeArchived: filters.showArchived }),
      filters.showEvidence ? repository.listEvidence({ companyIds: ids, limit: 100, includeArchived: filters.showArchived, evidenceId: filters.source }) : Promise.resolve([]),
    ]);
    // The layers need migration 0031; without it they are empty rather than failing the timeline.
    const layers = filters.showSignals || filters.showStages
      ? await repository.signals.listTimelineLayers(ids).catch((error) => { logFailure("page", "context.timeline.layers", error); return { signals: [], stageItems: [] }; })
      : { signals: [], stageItems: [] };
    loaded = {
      ...layers,
      companies: companies.map((company) => ({ id: company.id, name: company.name, isSelf: company.isSelf, category: company.category, archived: company.status === "archived" })),
      events,
      trends,
      evidence: evidence.filter((item) => ids.includes(item.companyId)).map((item) => ({ id: item.id, companyId: item.companyId, title: item.title, date: item.publishedAt ?? item.retrievedAt })),
    };
  } catch (error) {
    logFailure("page", "context.timeline", error);
  }
  if (!loaded) {
    return <Unavailable what="The timeline (events need migration 0030)" />;
  }
  const requestedEventId = single(params.event);
  const returnHref = localViewHref(single(params.returnTo) ?? null);
  const returnTarget = returnHref ? { href: returnHref, label: returnLabel(returnHref) ?? "previous page" } : undefined;
  const focusedEvent = loaded.events.find((event) => event.id === requestedEventId && !event.supersededById && (event.state === "accepted" || event.state === "proposed"));
  // Say what happened to an event that was rejected (for example just now from its own modal), not only that it is missing.
  const requestedRejected = requestedEventId && !focusedEvent
    ? await getEventRepository().getEvent(requestedEventId).then((event) => (event && event.state === "rejected" && loaded?.companies.some((company) => company.id === event.companyId) ? event : null)).catch(() => null)
    : null;
  const adjustedForFocus = Boolean(focusedEvent && ((filters.types.length && !filters.types.includes(focusedEvent.eventType)) || (focusedEvent.state === "proposed" && filters.state !== "all")));
  if (focusedEvent) {
    if (filters.types.length && !filters.types.includes(focusedEvent.eventType)) filters.types = [];
    if (focusedEvent.state === "proposed") filters.state = "all";
  }
  const layout = buildTimelineLayout({ ...loaded, filters, now });
  const href = (patch: Parameters<typeof timelineHref>[2]) => timelineHref({ scope }, filters, patch);
  const toggleType = (type: (typeof CI_EVENT_TYPES)[number]) => href({ types: filters.types.includes(type) ? filters.types.filter((item) => item !== type) : [...filters.types, type] });
  const readOnly = loaded.companies.filter((company) => company.archived).map((company) => company.id);
  const trendCompanies: TrendCompany[] = loaded.companies
    .filter((company) => company.category !== "industry_governance" || loaded.events.some((event) => event.companyId === company.id))
    .map((company) => ({
      id: company.id,
      name: company.name,
      readOnly: company.archived,
      acceptedEvents: loaded.events.filter((event) => event.companyId === company.id && event.state === "accepted" && !event.supersededById).length,
    }))
    .sort((left, right) => right.acceptedEvents - left.acceptedEvents || left.name.localeCompare(right.name));
  const [narrative, rhythm] = await Promise.all([
    repositoryNarrative(loaded.companies.map((company) => company.id), loaded.events),
    repositoryRhythm(loaded.companies, now),
  ]);
  const proposedCount = loaded.events.filter((event) => event.state === "proposed").length;
  const anyEvents = loaded.events.some((event) => event.state === "accepted") || (filters.state === "all" && proposedCount > 0);
  return (
    <div className="space-y-4">
      <MarketContextControl path="/context" params={params} />
      {filters.source ? <p className="text-sm text-ink-muted">Events citing one captured source. <Link prefetch={false} href={`/competitive-intelligence/evidence/${encodeURIComponent(filters.source)}`} className="text-brand-ink underline">Open source</Link> · <Link prefetch={false} href={href({ source: undefined })} className="text-brand-ink underline">Clear source filter</Link></p> : null}
      {requestedEventId ? <p role="status" className="text-sm text-ink-muted">{focusedEvent ? adjustedForFocus ? "Event selected. Type/review filters were widened to reveal it; the selected company scope is unchanged." : "Event selected and focused on the Timeline." : requestedRejected ? `Rejected: “${requestedRejected.description}” is not on the Timeline. The decision is kept in history.` : "This event is not available in the current company scope or source filter, regulatory context is hidden, or it is archived, rejected or superseded. Include regulatory context, choose its company or inspect its review history."}</p> : null}
      <Card>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex items-center gap-1.5" role="group" aria-label="Window">
            {TIMELINE_WINDOWS.map((window) => <Link prefetch={false} key={window} href={href({ window })} aria-current={filters.window === window ? "true" : undefined} className={chip(filters.window === window)}>{TIMELINE_WINDOW_LABELS[window]}</Link>)}
          </div>
          <div className="flex items-center gap-1.5" role="group" aria-label="Review state">
            <Link prefetch={false} href={href({ state: "accepted" })} className={chip(filters.state === "accepted")}>Accepted</Link>
            <Link prefetch={false} href={href({ state: "all" })} className={chip(filters.state === "all")}>Include proposed{proposedCount ? ` (${proposedCount})` : ""}</Link>
          </div>
          <Link prefetch={false} href={href({ showEvidence: !filters.showEvidence })} aria-pressed={filters.showEvidence} className={chip(filters.showEvidence)}>Show evidence dates</Link>
          <Link prefetch={false} href={href({ showSignals: !filters.showSignals })} aria-pressed={filters.showSignals} className={chip(filters.showSignals)}>Show signals</Link>
          <Link prefetch={false} href={href({ showStages: !filters.showStages })} aria-pressed={filters.showStages} className={chip(filters.showStages)}>Show stage shifts</Link>
          <Link prefetch={false} href={href({ showArchived: !filters.showArchived })} aria-pressed={filters.showArchived} className={chip(filters.showArchived)}>Show archived</Link>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Event types">
          <span className="mr-1 text-xs font-medium text-ink-muted">Types</span>
          <Link prefetch={false} href={href({ types: [] })} className={chip(!filters.types.length)}>All</Link>
          {CI_EVENT_TYPES.map((type) => <Link prefetch={false} key={type} href={toggleType(type)} aria-pressed={filters.types.includes(type)} className={chip(filters.types.includes(type))}>{CI_EVENT_TYPE_LABELS[type]}</Link>)}
        </div>
      </Card>
      {!anyEvents ? (
        <EmptyState
          title="No reviewed events yet"
          description={proposedCount
            ? `${proposedCount} extracted event${proposedCount === 1 ? " is" : "s are"} waiting for review. Accept them in a company's review queue, or include proposed events to preview them here.`
            : "No accepted dates in this scope is a valid outcome. Read selected Statements in Exploration and optionally find Timeline candidates; review a supported dated proposal before it appears here. Accepting a Signal does not create an event."}
        >
          <Link prefetch={false} href={`/exploration?tab=statements${scope ? `&scope=${encodeURIComponent(scope)}` : ""}${filters.marketContext ? "" : "&market=0"}`} className="text-sm font-medium text-brand-ink hover:underline">Read Statements / find dated candidates</Link>
          {proposedCount ? <Link prefetch={false} href="/competitive-intelligence/issues?category=review" className="text-sm font-medium text-brand-ink hover:underline">Open review queue</Link> : null}
          {proposedCount ? <Link prefetch={false} href={href({ state: "all" })} className="text-sm font-medium text-brand-ink hover:underline">Include proposed</Link> : null}
        </EmptyState>
      ) : null}
      <TimelineCanvas returnTo={focusedEvent ? returnTarget : undefined} key={`${scope ?? "all"}:${filters.marketContext}:${requestedEventId ?? "timeline"}`} layout={layout} events={loaded.events} trends={loaded.trends} trendCompanies={trendCompanies} readOnlyCompanyIds={readOnly} initialEventId={focusedEvent?.id} />
      <p className="text-xs text-ink-muted">
        Positions come from stored event dates; nothing on this view is scored by AI. Rejected and corrected events are kept in each company&apos;s event history.
        {filters.showArchived ? " Archived organisations are shown read-only." : ""}
      </p>
      {narrative || rhythm.length ? (
        <details className="space-y-4">
          <summary className="cursor-pointer text-sm font-medium text-brand-ink">Publishing rhythm and narrative statistics</summary>
          <div className="mt-4 space-y-4">
            {narrative ? <NarrativeCard narrative={narrative} /> : null}
            <RhythmCard companies={rhythm} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
