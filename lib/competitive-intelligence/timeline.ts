import { CI_BUYING_STAGES, buyingStageLabel } from "./stage-prior";
import { CI_EVENT_TYPES, isEventType, isMarketEvent, type CiEvent, type CiEventType } from "./events";
import { includesMarketContext } from "../scope";

/**
 * Pure layout for the Context → Timeline tab. The server builds lanes and day
 * offsets; the client only converts days to pixels for the chosen window and
 * collapses overlapping points into "+n" clusters. Nothing here reads storage.
 */

export const TIMELINE_WINDOWS = ["90d", "1y", "2y", "all"] as const;
export type TimelineWindow = (typeof TIMELINE_WINDOWS)[number];
export const TIMELINE_WINDOW_LABELS: Record<TimelineWindow, string> = { "90d": "90 days", "1y": "1 year", "2y": "2 years", all: "All" };
const WINDOW_DAYS: Record<Exclude<TimelineWindow, "all">, number> = { "90d": 90, "1y": 365, "2y": 730 };

export type TimelineStateFilter = "accepted" | "all";

export interface TimelineFilters {
  window: TimelineWindow;
  types: CiEventType[];
  state: TimelineStateFilter;
  showArchived: boolean;
  showEvidence: boolean;
  showSignals: boolean;
  showStages: boolean;
  marketContext: boolean;
  source?: string;
}

type Params = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseTimelineFilters(params: Params): TimelineFilters {
  const window = single(params.window);
  const types = (single(params.types) ?? "").split(",").map((type) => type.trim()).filter(isEventType);
  return {
    window: (TIMELINE_WINDOWS as readonly string[]).includes(window ?? "") ? window as TimelineWindow : "1y",
    types: [...new Set(types)],
    state: single(params.state) === "all" ? "all" : "accepted",
    showArchived: single(params.showArchived) === "1",
    showEvidence: single(params.evidence) === "1",
    showSignals: single(params.signals) === "1",
    showStages: single(params.stages) === "1",
    marketContext: includesMarketContext(params.market),
    ...(single(params.source) ? { source: single(params.source) } : {}),
  };
}

/** Query string for the timeline tab; defaults are omitted so URLs stay short. */
export function timelineHref(base: { scope?: string | null }, filters: TimelineFilters, patch: Partial<TimelineFilters> = {}) {
  const next = { ...filters, ...patch };
  const query = new URLSearchParams({ tab: "timeline" });
  if (base.scope) query.set("scope", base.scope);
  if (next.window !== "1y") query.set("window", next.window);
  if (next.types.length) query.set("types", next.types.join(","));
  if (next.state !== "accepted") query.set("state", next.state);
  if (next.showArchived) query.set("showArchived", "1");
  if (next.showEvidence) query.set("evidence", "1");
  if (next.showSignals) query.set("signals", "1");
  if (next.showStages) query.set("stages", "1");
  if (!next.marketContext) query.set("market", "0");
  if (next.source) query.set("source", next.source);
  return `/context?${query}`;
}

export const DAY_MS = 86_400_000;

function dayNumber(isoDate: string) {
  return Math.floor(Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`) / DAY_MS);
}

function monthEndDay(isoDate: string) {
  const [year, month] = isoDate.slice(0, 7).split("-").map(Number);
  return Math.floor(Date.UTC(year, month, 1) / DAY_MS);
}

export interface TimelinePoint {
  id: string;
  kind: "event" | "evidence" | "signal" | "stage";
  companyId: string;
  /** Days from the canvas start; a month-precision event spans [start, end). */
  start: number;
  end: number;
  span: boolean;
  dashed: boolean;
  future: boolean;
  label: string;
  date: string;
  eventType: CiEventType | null;
  /** Extra tooltip text for signal and stage layers. */
  detail?: string;
}

export interface TimelineLane {
  id: string;
  label: string;
  kind: "market" | "company";
  isSelf: boolean;
  archived: boolean;
  points: TimelinePoint[];
}

export interface TimelineLayout {
  /** First calendar day of the canvas (ISO date) and total length in days. */
  startDate: string;
  totalDays: number;
  nowDay: number;
  windowDays: number;
  lanes: TimelineLane[];
  eventCount: number;
  futureCount: number;
  /** Month ticks: day offset and label, for the axis. */
  ticks: Array<{ day: number; label: string; year: boolean }>;
}

export interface TimelineCompany {
  id: string;
  name: string;
  isSelf: boolean;
  category: "competitor" | "industry_governance";
  archived: boolean;
}

export interface TimelineEvidenceItem {
  id: string;
  companyId: string;
  title: string;
  date: string;
}

export interface TimelineSignalItem {
  id: string;
  companyId: string;
  statement: string;
  /** Date of the earliest evidence the signal cites; a signal has no date of its own. */
  date: string;
  occurrenceCount: number;
  claimType: 1 | 2 | 3 | 4;
}

export interface TimelineStageItem {
  evidenceId: string;
  companyId: string;
  date: string;
  stage: string;
}

export interface StageShift {
  companyId: string;
  /** First day of the month where the dominant stage changed. */
  month: string;
  from: string;
  to: string;
  items: number;
}

/**
 * Months where a company's content moved to a different buying stage. Evidence is bucketed by
 * its own date; a month's dominant stage is the one with most items (ties go to the earlier
 * stage). Months with fewer than `minItems` classified items are skipped so one page cannot
 * register as a shift. Counts only: a shift says where content went, not why.
 */
export function detectStageShifts(items: TimelineStageItem[], minItems = 2): StageShift[] {
  const order = new Map<string, number>(CI_BUYING_STAGES.map(([slug], index) => [slug, index]));
  const byCompany = new Map<string, Map<string, Map<string, number>>>();
  for (const item of items) {
    if (!order.has(item.stage) || !/^\d{4}-\d{2}/.test(item.date)) continue;
    const months = byCompany.get(item.companyId) ?? new Map<string, Map<string, number>>();
    const month = `${item.date.slice(0, 7)}-01`;
    const counts = months.get(month) ?? new Map<string, number>();
    counts.set(item.stage, (counts.get(item.stage) ?? 0) + 1);
    months.set(month, counts);
    byCompany.set(item.companyId, months);
  }
  const shifts: StageShift[] = [];
  for (const [companyId, months] of byCompany) {
    let previous: string | null = null;
    for (const month of [...months.keys()].sort()) {
      const counts = months.get(month)!;
      const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
      if (total < minItems) continue;
      const dominant = [...counts.entries()].sort((left, right) => right[1] - left[1] || order.get(left[0])! - order.get(right[0])!)[0][0];
      if (previous && previous !== dominant) shifts.push({ companyId, month, from: previous, to: dominant, items: counts.get(dominant)! });
      previous = dominant;
    }
  }
  return shifts.sort((left, right) => left.month.localeCompare(right.month) || left.companyId.localeCompare(right.companyId));
}

/**
 * Which events the canvas shows. Accepted only by default; `state=all` adds proposed
 * ones (drawn dashed). Rejected and superseded events never render but stay stored.
 * Archived companies are excluded unless `showArchived` is on.
 */
export function visibleEvents(events: CiEvent[], filters: Pick<TimelineFilters, "state" | "types" | "showArchived">) {
  const types = filters.types.length ? new Set<string>(filters.types) : null;
  return events.filter((event) => (
    (event.state === "accepted" || (filters.state === "all" && event.state === "proposed")) &&
    !event.supersededById &&
    (filters.showArchived || !event.companyArchived) &&
    (!types || types.has(event.eventType))
  ));
}

export function buildTimelineLayout(input: {
  events: CiEvent[];
  companies: TimelineCompany[];
  filters: TimelineFilters;
  now: Date;
  evidence?: TimelineEvidenceItem[];
  signals?: TimelineSignalItem[];
  stageItems?: TimelineStageItem[];
}): TimelineLayout {
  const { filters } = input;
  const companies = input.companies.filter((company) => (filters.showArchived || !company.archived) && (filters.marketContext || company.category !== "industry_governance"));
  const events = visibleEvents(input.events, filters).filter((event) => filters.marketContext || event.companyCategory !== "industry_governance");
  const known = new Set(companies.map((company) => company.id));
  const evidence = filters.showEvidence ? (input.evidence ?? []).filter((item) => known.has(item.companyId)) : [];
  const signals = filters.showSignals ? (input.signals ?? []).filter((item) => known.has(item.companyId)) : [];
  const shifts = filters.showStages ? detectStageShifts((input.stageItems ?? []).filter((item) => known.has(item.companyId))) : [];
  const nowAbs = Math.floor(input.now.getTime() / DAY_MS);

  const days = [nowAbs, ...events.flatMap((event) => [dayNumber(event.eventDate), event.datePrecision === "month" ? monthEndDay(event.eventDate) : dayNumber(event.eventDate) + 1]), ...evidence.map((item) => dayNumber(item.date)), ...signals.map((item) => dayNumber(item.date)), ...shifts.flatMap((shift) => [dayNumber(shift.month), monthEndDay(shift.month)])].filter(Number.isFinite);
  const windowDays = filters.window === "all" ? Math.max(30, Math.max(...days) - Math.min(...days)) : WINDOW_DAYS[filters.window];
  // The canvas always shows a full window before Now and a margin after it, then
  // extends to whatever older or future events exist. Events outside the visible
  // range are reached by scrolling.
  const padding = Math.max(7, Math.round(windowDays * 0.04));
  const firstDay = Math.min(nowAbs - windowDays, ...days) - padding;
  const lastDay = Math.max(nowAbs + Math.round(windowDays * 0.15), ...days) + padding;
  // Start on the first of a month so ticks line up.
  const startDate = new Date(firstDay * DAY_MS);
  const startAbs = Math.floor(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1) / DAY_MS);
  const totalDays = lastDay - startAbs;

  const toPoint = (event: CiEvent): TimelinePoint => {
    const start = dayNumber(event.eventDate) - startAbs;
    const span = event.datePrecision === "month";
    const end = span ? monthEndDay(event.eventDate) - startAbs : start + 1;
    return {
      id: event.id,
      kind: "event",
      companyId: event.companyId,
      start,
      end,
      span,
      dashed: event.state === "proposed",
      future: start + startAbs > nowAbs,
      label: event.description,
      date: event.eventDate,
      eventType: event.eventType,
    };
  };
  const byPosition = (left: TimelinePoint, right: TimelinePoint) => left.start - right.start || left.end - right.end || left.id.localeCompare(right.id);

  const market: TimelineLane = {
    id: "market",
    label: "Market context",
    kind: "market",
    isSelf: false,
    archived: false,
    points: events.filter(isMarketEvent).map(toPoint).sort(byPosition),
  };
  const laneCompanies = companies
    .filter((company) => company.category !== "industry_governance")
    .sort((left, right) => Number(right.isSelf) - Number(left.isSelf) || left.name.localeCompare(right.name));
  const lanes: TimelineLane[] = laneCompanies.map((company) => ({
    id: company.id,
    label: company.name,
    kind: "company",
    isSelf: company.isSelf,
    archived: company.archived,
    points: [
      ...events.filter((event) => event.companyId === company.id && !isMarketEvent(event)).map(toPoint),
      ...evidence.filter((item) => item.companyId === company.id).map((item) => {
        const start = dayNumber(item.date) - startAbs;
        return {
          id: item.id, kind: "evidence" as const, companyId: item.companyId, start, end: start + 1, span: false,
          dashed: false, future: start + startAbs > nowAbs, label: item.title, date: item.date.slice(0, 10), eventType: null,
        };
      }),
      ...signals.filter((item) => item.companyId === company.id).map((item) => {
        const start = dayNumber(item.date) - startAbs;
        return {
          id: item.id, kind: "signal" as const, companyId: item.companyId, start, end: start + 1, span: false,
          dashed: false, future: start + startAbs > nowAbs, label: item.statement, date: item.date.slice(0, 10), eventType: null,
          detail: `${item.occurrenceCount} page${item.occurrenceCount === 1 ? "" : "s"} · first seen in evidence dated ${item.date.slice(0, 10)}`,
        };
      }),
      ...shifts.filter((shift) => shift.companyId === company.id).map((shift) => {
        const start = dayNumber(shift.month) - startAbs;
        return {
          id: `${shift.companyId}:${shift.month}`, kind: "stage" as const, companyId: shift.companyId, start, end: monthEndDay(shift.month) - startAbs, span: true,
          dashed: false, future: false, label: `${buyingStageLabel(shift.from)} → ${buyingStageLabel(shift.to)}`, date: shift.month.slice(0, 7), eventType: null,
          detail: `Most content that month sits at ${buyingStageLabel(shift.to)} (${shift.items} item${shift.items === 1 ? "" : "s"}); the month before it was ${buyingStageLabel(shift.from)}.`,
        };
      }),
    ].sort(byPosition),
  }));

  const ticks: TimelineLayout["ticks"] = [];
  const step = windowDays > 800 ? 3 : 1;
  for (let cursor = new Date(startAbs * DAY_MS); Math.floor(cursor.getTime() / DAY_MS) < lastDay; cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + step, 1))) {
    const year = cursor.getUTCMonth() === 0;
    ticks.push({
      day: Math.floor(cursor.getTime() / DAY_MS) - startAbs,
      // Short windows rarely show a January tick, so month labels carry the year there.
      label: year
        ? String(cursor.getUTCFullYear())
        : `${cursor.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}${windowDays <= 120 ? ` ’${String(cursor.getUTCFullYear()).slice(2)}` : ""}`,
      year,
    });
  }

  return {
    startDate: new Date(startAbs * DAY_MS).toISOString().slice(0, 10),
    totalDays,
    nowDay: nowAbs - startAbs,
    windowDays,
    lanes: [market, ...lanes],
    eventCount: events.length,
    futureCount: events.filter((event) => dayNumber(event.eventDate) > nowAbs).length,
    ticks,
  };
}

export interface TimelineCluster {
  start: number;
  end: number;
  points: TimelinePoint[];
}

/**
 * Collapses points in one lane that sit within `thresholdDays` of each other
 * (the canvas passes 2% of the visible window). Input must be sorted by start.
 */
export function clusterPoints(points: TimelinePoint[], thresholdDays: number): TimelineCluster[] {
  const clusters: TimelineCluster[] = [];
  for (const point of points) {
    const last = clusters.at(-1);
    if (last && point.start - last.points.at(-1)!.start <= thresholdDays) {
      last.points.push(point);
      last.end = Math.max(last.end, point.end);
    } else {
      clusters.push({ start: point.start, end: point.end, points: [point] });
    }
  }
  return clusters;
}

export const TIMELINE_TYPE_OPTIONS = CI_EVENT_TYPES;
