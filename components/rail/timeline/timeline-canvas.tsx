"use client";

import { setUrlParam } from "../../../lib/url-state";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CI_EVENT_TYPE_LABELS, formatEventDate, type CiEvent } from "../../../lib/competitive-intelligence/events";
import type { CiTrend } from "../../../lib/competitive-intelligence/events-repository";
import { clusterPoints, type TimelineLayout, type TimelinePoint } from "../../../lib/competitive-intelligence/timeline";
import { companyColor } from "../../../lib/scope";
import { EventModal } from "./event-modal";
import { TrendsPanel, type TrendCompany } from "./trends-panel";

const WIDE_LABEL = 168;
const NARROW_LABEL = 112;
const LANE_HEIGHT = 64;
const MARKET_COLOR = "#64748b";

/**
 * Context → Timeline canvas (plan 2.3). Lanes per entity with the market band on top,
 * a Now marker that stays reachable when scrolled away, month precision drawn as a
 * span, proposed events dashed, and overlapping points collapsed into "+n" clusters.
 * The window preset sets the zoom; everything outside it is reached by scrolling.
 */
export function TimelineCanvas({ layout, events, trends, trendCompanies, readOnlyCompanyIds, initialEventId, returnTo }: {
  layout: TimelineLayout;
  events: CiEvent[];
  trends: CiTrend[];
  trendCompanies: TrendCompany[];
  readOnlyCompanyIds: string[];
  initialEventId?: string;
  /** A validated local page the user came from, offered as Back from the open event. */
  returnTo?: { href: string; label: string };
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [labelWidth, setLabelWidth] = useState(WIDE_LABEL);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [open, setOpenState] = useState<string[] | null>(initialEventId && events.some((event) => event.id === initialEventId) ? [initialEventId] : null);
  // The open event lives in the URL too, so an evidence citation's Back link can reopen it.
  const setOpen = (next: string[] | null) => { setOpenState(next); setUrlParam("event", next?.[0] ?? null); };
  const [trendId, setTrendId] = useState<string | null>(null);
  const loadedById = useMemo(() => new Map(events.map((event) => [event.id, event])), [events]);
  // Events opened from a thread that the current view does not load: fetched one by one, never widening the Timeline.
  const [fetched, setFetched] = useState<Map<string, CiEvent>>(new Map());
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const byId = useMemo(() => new Map([...fetched, ...loadedById]), [fetched, loadedById]);
  // Where Back returns to after following a thread or a cluster list.
  const [trail, setTrail] = useState<string[][]>([]);
  async function pick(id: string) {
    let known = byId.has(id);
    if (!known && !unavailable.has(id)) {
      try {
        const response = await fetch(`/api/v1/competitive-intelligence/events/${encodeURIComponent(id)}`);
        const payload = response.ok ? await response.json() as { event?: CiEvent } : null;
        if (payload?.event) {
          const event = payload.event;
          setFetched((current) => new Map(current).set(event.id, event));
          known = true;
        }
      } catch { /* shown as unavailable below */ }
      if (!known) { setUnavailable((current) => new Set(current).add(id)); return; }
    }
    if (known) {
      if (open) setTrail((current) => [...current, open]);
      setOpen([id]);
    }
  }
  const highlighted = useMemo(() => {
    const trend = trends.find((item) => item.id === trendId);
    return trend ? new Set(trend.citations.map((citation) => citation.eventId).filter((id): id is string => Boolean(id))) : null;
  }, [trendId, trends]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => {
      const label = element.clientWidth < 640 ? NARROW_LABEL : WIDE_LABEL;
      setLabelWidth(label);
      setWidth(Math.max(160, element.clientWidth - label));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pxPerDay = width ? width / layout.windowDays : 0;
  const canvasWidth = Math.ceil(layout.totalDays * pxPerDay);
  const nowX = layout.nowDay * pxPerDay;

  function scrollToNow(behavior: ScrollBehavior = "smooth") {
    // Now sits at 85% of the visible window, so recent history and the near future both show.
    scroller.current?.scrollTo({ left: Math.max(0, nowX - width * 0.85), behavior });
  }
  useEffect(() => {
    const point = initialEventId ? layout.lanes.flatMap((lane) => lane.points).find((item) => item.id === initialEventId) : undefined;
    if (pxPerDay && point) scroller.current?.scrollTo({ left: Math.max(0, point.start * pxPerDay - width * 0.5), behavior: "auto" });
    else if (pxPerDay) scrollToNow("auto");
    // Re-centre only when the zoom changes, not on every scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pxPerDay, layout.windowDays, initialEventId]);

  const nowHidden = width > 0 && (nowX < scrollLeft || nowX > scrollLeft + width);
  const nowSide = nowX < scrollLeft ? "left" : "right";
  const threshold = layout.windowDays * 0.02;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="relative min-w-0 rounded-xl bg-surface shadow-sm ring-1 ring-line" aria-label="Evolution timeline">
        <div
          ref={scroller}
          onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}
          className="relative overflow-x-auto overscroll-x-contain"
        >
          {width ? (
            <div className="relative" style={{ width: canvasWidth + labelWidth }}>
              <Axis layout={layout} pxPerDay={pxPerDay} nowX={nowX} labelWidth={labelWidth} />
              {layout.lanes.map((lane) => (
                <div key={lane.id} className={`relative flex border-t border-line ${lane.kind === "market" ? "bg-subtle" : lane.isSelf ? "bg-brand-tint/40" : ""}`} style={{ height: LANE_HEIGHT }}>
                  <div className={`sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-line px-3 ${lane.kind === "market" ? "bg-subtle" : lane.isSelf ? "bg-brand-tint" : "bg-surface"}`} style={{ width: labelWidth }}>
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: lane.kind === "market" ? MARKET_COLOR : companyColor(lane.id) }} />
                    <span className="min-w-0 truncate text-sm text-ink" title={lane.label}>{lane.label}</span>
                    {lane.isSelf ? <span className="rounded bg-brand px-1 text-[10px] font-medium text-on-brand">You</span> : null}
                    {lane.archived ? <span className="rounded bg-subtle px-1 text-[10px] text-ink-muted">Archived</span> : null}
                  </div>
                  <div className="relative flex-1">
                    <LanePoints
                      points={lane.points}
                      color={lane.kind === "market" ? MARKET_COLOR : companyColor(lane.id)}
                      pxPerDay={pxPerDay}
                      threshold={threshold}
                      highlighted={highlighted}
                      byId={byId}
                      onOpen={setOpen}
                    />
                  </div>
                </div>
              ))}
              <div aria-hidden="true" className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 bg-danger" style={{ left: labelWidth + nowX }} />
            </div>
          ) : <div style={{ height: LANE_HEIGHT * (layout.lanes.length + 1) }} />}
        </div>
        {nowHidden ? (
          <button
            type="button"
            onClick={() => scrollToNow()}
            className={`absolute top-1.5 z-30 rounded-full bg-danger px-2.5 py-0.5 text-xs font-medium text-white shadow ${nowSide === "left" ? "" : "right-2"}`}
            style={nowSide === "left" ? { left: labelWidth + 8 } : undefined}
          >
            {nowSide === "left" ? "← Now" : "Now →"}
          </button>
        ) : null}
        <Legend />
      </section>
      <TrendsPanel trends={trends} companies={trendCompanies} selected={trendId} onSelect={setTrendId} events={byId} />
      <EventModal
        ids={open}
        events={byId}
        readOnlyCompanyIds={readOnlyCompanyIds}
        onClose={() => { setTrail([]); setOpen(null); }}
        onPick={(id) => { void pick(id); }}
        unavailable={unavailable}
        returnTo={returnTo}
        onBack={trail.length ? () => { const previous = trail[trail.length - 1]; setTrail(trail.slice(0, -1)); setOpen(previous); } : undefined}
      />
    </div>
  );
}

function Axis({ layout, pxPerDay, nowX, labelWidth }: { layout: TimelineLayout; pxPerDay: number; nowX: number; labelWidth: number }) {
  // Drop month ticks that would crowd their neighbour; year ticks always show.
  const minGap = 44;
  const shown = layout.ticks.reduce<{ ticks: typeof layout.ticks; last: number }>((state, tick) => {
    const x = tick.day * pxPerDay;
    return !tick.year && x - state.last < minGap ? state : { ticks: [...state.ticks, tick], last: x };
  }, { ticks: [], last: -Infinity }).ticks;
  return (
    <div className="relative flex h-8 bg-surface">
      <div className="sticky left-0 z-20 shrink-0 border-r border-line bg-surface px-3 py-2 text-xs text-ink-muted" style={{ width: labelWidth }}>
        {layout.eventCount} event{layout.eventCount === 1 ? "" : "s"}{layout.futureCount ? ` · ${layout.futureCount} upcoming` : ""}
      </div>
      <div className="relative flex-1">
        {shown.map((tick) => {
          const x = tick.day * pxPerDay;
          return (
            <span key={tick.day} className={`absolute top-0 h-full border-l pl-1 pt-2 text-[11px] ${tick.year ? "border-line-strong font-medium text-ink" : "border-line text-ink-muted"}`} style={{ left: x }}>
              {tick.label}
            </span>
          );
        })}
        <span className="absolute top-1 z-10 -translate-x-1/2 rounded-full bg-danger px-1.5 text-[10px] font-medium text-white" style={{ left: nowX }}>Now</span>
      </div>
    </div>
  );
}

function LanePoints({ points, color, pxPerDay, threshold, highlighted, byId, onOpen }: {
  points: TimelinePoint[];
  color: string;
  pxPerDay: number;
  threshold: number;
  highlighted: Set<string> | null;
  byId: Map<string, CiEvent>;
  onOpen: (ids: string[]) => void;
}) {
  const evidence = points.filter((point) => point.kind === "evidence");
  const signals = points.filter((point) => point.kind === "signal");
  const stages = points.filter((point) => point.kind === "stage");
  const clusters = clusterPoints(points.filter((point) => point.kind === "event"), threshold);
  return (
    <>
      {evidence.map((point) => (
        <a
          key={point.id}
          href={`/competitive-intelligence/evidence/${point.id}`}
          title={`Evidence · ${point.date} · ${point.label}`}
          className="absolute bottom-2 size-2 -translate-x-1/2 rotate-45 border border-ink-muted bg-surface hover:bg-ink-muted"
          style={{ left: point.start * pxPerDay }}
        />
      ))}
      {stages.map((point) => (
        <span
          key={point.id}
          title={`Stage shift · ${point.label}\n${point.detail ?? ""}`}
          aria-label={`Stage shift in ${point.date}: ${point.label}`}
          className="absolute bottom-0.5 flex h-2 items-center justify-end overflow-hidden rounded-sm border-r-4 border-ink"
          style={{ left: point.start * pxPerDay, width: Math.max(10, (point.end - point.start) * pxPerDay), background: `repeating-linear-gradient(135deg, ${color}99 0 3px, transparent 3px 6px)` }}
        />
      ))}
      {signals.map((point) => (
        <a
          key={point.id}
          href={`/exploration?tab=signals#signal-${point.id}`}
          title={`Signal · ${point.label}\n${point.detail ?? ""}`}
          aria-label={`Signal: ${point.label}`}
          className="absolute bottom-3.5 size-2 -translate-x-1/2 rounded-[2px] hover:ring-2 hover:ring-brand"
          style={{ left: point.start * pxPerDay, background: color }}
        />
      ))}
      {clusters.map((cluster, index) => {
        const next = clusters[index + 1];
        const x = cluster.start * pxPerDay;
        const room = next ? next.start * pxPerDay - x - 10 : 180;
        const ids = cluster.points.map((point) => point.id);
        const lit = highlighted ? ids.some((id) => highlighted.has(id)) : true;
        const first = cluster.points[0];
        const firstEvent = byId.get(first.id);
        const label = cluster.points.length > 1 ? `${cluster.points.length} events` : first.label;
        const title = cluster.points.map((point) => `${firstEventDate(byId.get(point.id), point)} · ${point.label}${point.dashed ? " (proposed)" : ""}`).join("\n");
        return (
          <button
            key={`${first.id}-${cluster.points.length}`}
            type="button"
            onClick={() => onOpen(ids)}
            title={title}
            aria-label={cluster.points.length > 1 ? `${cluster.points.length} events around ${first.date}` : `${firstEvent ? CI_EVENT_TYPE_LABELS[firstEvent.eventType] : "Event"}: ${first.label}, ${first.date}`}
            className={`group absolute top-2 flex flex-col items-start text-left transition-opacity ${lit ? "" : "opacity-25"}`}
            style={{ left: x }}
          >
            {first.span && cluster.points.length === 1 ? (
              <span
                className={`block h-3 rounded-full ${first.dashed ? "border-2 border-dashed bg-transparent" : ""} ${highlighted && lit ? "ring-2 ring-brand ring-offset-1" : ""}`}
                style={{ width: Math.max(8, (first.end - first.start) * pxPerDay), background: first.dashed ? undefined : `${color}66`, borderColor: color }}
              />
            ) : (
              <span className="flex items-center gap-1">
                <span
                  className={`block size-3 -translate-x-1/2 rounded-full ${first.dashed ? "border-2 border-dashed bg-surface" : ""} ${highlighted && lit ? "ring-2 ring-brand ring-offset-1" : ""}`}
                  style={{ background: first.dashed ? undefined : color, borderColor: color }}
                />
                {cluster.points.length > 1 ? <span className="-ml-1 rounded-full bg-ink px-1.5 text-[10px] font-medium leading-4 text-surface">+{cluster.points.length - 1}</span> : null}
              </span>
            )}
            {room > 36 ? (
              <span className="mt-1 block truncate text-xs text-ink group-hover:underline" style={{ maxWidth: Math.min(180, room) }}>
                {label}
              </span>
            ) : null}
            {room > 36 ? <span className="block text-[10px] text-ink-muted">{firstEventDate(firstEvent, first)}{first.future ? " · upcoming" : ""}</span> : null}
          </button>
        );
      })}
    </>
  );
}

function firstEventDate(event: CiEvent | undefined, point: TimelinePoint) {
  return event ? formatEventDate(event) : point.date;
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-ink-muted">
      <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-ink-muted" /> Dated event</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-6 rounded-full bg-ink-muted/40" /> Month only</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full border-2 border-dashed border-ink-muted" /> Proposed, not yet reviewed</span>
      <span className="inline-flex items-center gap-1.5"><span className="rounded-full bg-ink px-1 text-[9px] text-surface">+n</span> Overlapping events</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2 rotate-45 border border-ink-muted" /> Evidence date</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-ink-muted" /> Signal (first seen)</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-6 rounded-sm border-r-4 border-ink bg-ink-muted/40" /> Stage shift (month)</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5 bg-danger" /> Now</span>
    </div>
  );
}
