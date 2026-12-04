import { isAutoFiled, reviewStatus } from "./auto-filing";
import { SAME_OCCURRENCE_DAYS, claimKey, dateGapDays } from "./claim-key";
import { confidenceWord } from "../context-manual";
import { CI_EVENT_TYPE_LABELS, type CiEvent } from "./events";

/**
 * Context → Changes (UX-05): what changed for each organisation over an explicit period, with
 * the coverage that makes "nothing changed" believable or not. Pure functions over stored rows:
 * nothing here calls AI, scores, or invents a change. Event date (when it happened) and
 * discovery time (when PMM OS recorded it) are kept apart.
 */

export const CHANGE_PERIOD_PRESETS = [30, 90, 180, 365] as const;
export const DEFAULT_CHANGE_DAYS = 90;
/** A monitored source whose last check is older than this (or three cadences) no longer supports "nothing changed". */
export const COVERAGE_STALE_DAYS = 14;

export type ChangePeriod = { from: string; to: string; days: number | null; label: string };

const DAY = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (date: Date) => date.toISOString().slice(0, 10);
const validDay = (value: string | undefined): value is string => Boolean(value && ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && day(new Date(`${value}T00:00:00Z`)) === value);

function labelFor(from: string, to: string) {
  const fmt = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
  return `${fmt(from)} to ${fmt(to)}`;
}

/** An explicit range wins; otherwise a preset number of days ending today; otherwise the default. Never guesses on bad input. */
export function resolveChangePeriod(input: { days?: string; from?: string; to?: string }, now: Date): ChangePeriod {
  const today = day(now);
  if (validDay(input.from) && validDay(input.to) && input.from <= input.to) {
    return { from: input.from, to: input.to, days: null, label: labelFor(input.from, input.to) };
  }
  const requested = Number(input.days);
  const days = (CHANGE_PERIOD_PRESETS as readonly number[]).includes(requested) ? requested : DEFAULT_CHANGE_DAYS;
  const from = day(new Date(now.getTime() - days * DAY));
  return { from, to: today, days, label: `Last ${days} days (${labelFor(from, today)})` };
}

export type CoverageSource = { enabled: boolean; monitoringState: string; latestStatus: string; lastCheckedAt: string | null; cadenceHours: number };
export type CoverageState = "no_sources" | "never_captured" | "failing" | "stale" | "ok";
export type Coverage = {
  state: CoverageState; monitored: number; failing: number; lastCheckedAt: string | null;
  /** What this means for reading "no changes", and what to do. */
  explanation: string;
};

const OK_STATUSES = new Set(["captured", "unchanged"]);

export function summariseCoverage(sources: CoverageSource[], now: Date): Coverage {
  const monitored = sources.filter((source) => source.enabled && source.monitoringState === "monitor");
  if (!monitored.length) {
    const held = sources.filter((source) => source.enabled && source.monitoringState === "blocked").length;
    return {
      state: "no_sources", monitored: 0, failing: 0, lastCheckedAt: null,
      explanation: held
        ? `No source is monitored: ${held} ${held === 1 ? "is" : "are"} held until you confirm it belongs to this organisation. Absence of changes says nothing until then.`
        : "No source is monitored for this organisation, so absence of changes says nothing. Add or confirm a source.",
    };
  }
  const checked = monitored.filter((source) => source.lastCheckedAt);
  const lastCheckedAt = checked.map((source) => source.lastCheckedAt as string).sort().at(-1) ?? null;
  if (!checked.length) {
    return { state: "never_captured", monitored: monitored.length, failing: 0, lastCheckedAt: null, explanation: "Sources are configured but none has been captured yet. Run Capture before reading anything into an empty period." };
  }
  const failing = monitored.filter((source) => !OK_STATUSES.has(source.latestStatus) && source.latestStatus !== "scanning" && source.latestStatus !== "not_checked");
  if (failing.length === monitored.length) {
    return { state: "failing", monitored: monitored.length, failing: failing.length, lastCheckedAt, explanation: "Every monitored source failed its last check. An empty period may be a coverage gap, not a quiet competitor." };
  }
  const stale = monitored.every((source) => {
    if (!source.lastCheckedAt) return true;
    const limit = Math.max(COVERAGE_STALE_DAYS * DAY, source.cadenceHours * 3 * 3_600_000);
    return now.getTime() - Date.parse(source.lastCheckedAt) > limit;
  });
  if (stale) {
    return { state: "stale", monitored: monitored.length, failing: failing.length, lastCheckedAt, explanation: "No monitored source has been checked recently. Capture again before trusting an empty period." };
  }
  return { state: "ok", monitored: monitored.length, failing: failing.length, lastCheckedAt, explanation: failing.length ? `${failing.length} of ${monitored.length} monitored sources failed their last check; the rest are current.` : "Monitored sources are current." };
}

export type ChangeRow = {
  id: string; description: string; typeLabel: string;
  eventDate: string; datePrecision: "day" | "month";
  /** When PMM OS recorded it; not when it happened. */
  discoveredAt: string;
  status: { label: string; tone: "success" | "warning" | "neutral"; hint?: string };
  evidence: { evidenceId: string; title: string | null; excerpt: string; sourceUrl: string | null }[];
  /** Included by AI and not yet reviewed by a person: on the Timeline, but say so when quoting it. */
  aiUnreviewed: boolean;
  /** How many stored events say this same thing (repeated mentions of one occurrence fold into one change). */
  mentions: number;
  /** Other wordings of the same occurrence, kept so nothing is silently dropped. */
  alsoDescribedAs: string[];
  /** Recorded after this person's last "mark as seen"; null when they are not tracking this organisation yet. */
  isNew: boolean | null;
  /** What the extraction recorded about why it may matter. Not verified, so it is labelled and given a confidence word. */
  implication: { text: string; confidence: "High" | "Medium" | "Low" | null } | null;
  /** A dossier cites stored evidence only; an accepted event without any is on the Timeline but left out of the dossier. */
  inDossier: boolean;
  futureDated: boolean;
};

export type InsightRow = { id: string; title: string; generatedAt: string; implication: string | null; assumptions: number; confidence: "High" | "Medium" | "Low" };

export type CompanyChanges = {
  companyId: string; companyName: string; isSelf: boolean;
  changes: ChangeRow[];
  /** Proposed events in the period: not changes yet, but waiting for a decision. */
  proposedInPeriod: number;
  /** Accepted events before the period, so an empty period can point at earlier history. */
  olderAccepted: number;
  /** The person's marker for this organisation (changes recorded up to here are seen); null when not tracking. */
  seenThrough: string | null;
  newCount: number;
  /** Accepted events recorded since the marker whose date falls outside the period, so a late arrival is never hidden by the date range. */
  newOutsidePeriod: number;
  /** Ranked insights generated in the period: what the dossier's "What is changing now" also draws on. */
  insights: InsightRow[];
  coverage: Coverage;
  /** Why the list is what it is, in one distinguishable state. */
  state: "changes" | "none_in_period" | "coverage_gap";
};

export function summariseCompanyChanges(input: {
  company: { id: string; name: string; isSelf: boolean };
  events: CiEvent[]; sources: CoverageSource[]; period: ChangePeriod; now: Date;
  /** This person's marker for the organisation, if they have started tracking. */
  seenThrough?: string | null;
  insights?: Array<{ id: string; title: string; generatedAt: string; implications: string[]; assumptions: string[]; confidence: number; finalScore: number }>;
}): CompanyChanges {
  const live = input.events.filter((event) => !event.supersededById && event.state !== "rejected");
  const inPeriod = (event: CiEvent) => event.eventDate >= input.period.from && event.eventDate <= input.period.to;
  const today = day(input.now);
  const accepted = live.filter((event) => event.state === "accepted");
  const rows = accepted.filter(inPeriod)
    .sort((left, right) => right.eventDate.localeCompare(left.eventDate) || right.createdAt.localeCompare(left.createdAt));
  const seenAt = input.seenThrough ? Date.parse(input.seenThrough) : Number.NaN;
  const recordedAfterSeen = (recorded: string) => Number.isFinite(seenAt) && Date.parse(recorded) > seenAt;
  const changes = groupRepeatedMentions(rows).map((group) => {
    const change = toChange(group, today);
    return { ...change, isNew: Number.isFinite(seenAt) ? recordedAfterSeen(change.discoveredAt) : null };
  });
  const coverage = summariseCoverage(input.sources, input.now);
  const state: CompanyChanges["state"] = changes.length ? "changes" : coverage.state === "ok" ? "none_in_period" : "coverage_gap";
  return {
    companyId: input.company.id, companyName: input.company.name, isSelf: input.company.isSelf,
    changes,
    proposedInPeriod: live.filter((event) => event.state === "proposed" && inPeriod(event)).length,
    olderAccepted: accepted.filter((event) => event.eventDate < input.period.from).length,
    seenThrough: Number.isFinite(seenAt) ? input.seenThrough ?? null : null,
    newCount: changes.filter((change) => change.isNew).length,
    newOutsidePeriod: accepted.filter((event) => !inPeriod(event) && recordedAfterSeen(event.createdAt)).length,
    insights: (input.insights ?? [])
      .filter((insight) => insight.generatedAt.slice(0, 10) >= input.period.from && insight.generatedAt.slice(0, 10) <= input.period.to)
      .sort((left, right) => right.finalScore - left.finalScore || right.generatedAt.localeCompare(left.generatedAt))
      .slice(0, 5)
      .map((insight) => ({ id: insight.id, title: insight.title, generatedAt: insight.generatedAt, implication: insight.implications[0] ?? null, assumptions: insight.assumptions.length, confidence: confidenceWord(insight.confidence) })),
    coverage, state,
  };
}

/**
 * Events that restate one occurrence become one change: same type, exact days a few days apart, and either the same
 * claim (identical significant words) or the same quote from the same evidence. A resemblance in wording alone is not
 * enough, because two distinct occurrences (two offices opened the same week) read alike; month-only dates never merge.
 */
function groupRepeatedMentions(events: CiEvent[]): CiEvent[][] {
  const groups: CiEvent[][] = [];
  for (const event of events) {
    const home = groups.find((group) => group.some((member) =>
      member.eventType === event.eventType
      && member.datePrecision === "day" && event.datePrecision === "day"
      && dateGapDays(member, event) <= SAME_OCCURRENCE_DAYS
      && (claimKey(member.eventType, member.description) === claimKey(event.eventType, event.description)
        || member.citations.some((cited) => event.citations.some((other) => other.evidenceId === cited.evidenceId && other.excerpt === cited.excerpt)))));
    if (home) home.push(event); else groups.push([event]);
  }
  return groups;
}

function toChange(group: CiEvent[], today: string): ChangeRow {
  // Lead with the member a person has reviewed, then one that cites evidence, then the earliest recorded.
  const lead = [...group].sort((left, right) =>
    Number(isAutoFiled(left)) - Number(isAutoFiled(right))
    || Number(right.citations.length > 0) - Number(left.citations.length > 0)
    || left.createdAt.localeCompare(right.createdAt))[0];
  const evidence = new Map<string, ChangeRow["evidence"][number]>();
  for (const member of group) for (const citation of member.citations) {
    if (!evidence.has(citation.evidenceId)) evidence.set(citation.evidenceId, { evidenceId: citation.evidenceId, title: citation.evidenceTitle ?? null, excerpt: citation.excerpt, sourceUrl: citation.sourceUrl ?? null });
  }
  // The lead's own words first; otherwise another mention's, so a merge never loses a recorded implication.
  const source = [lead, ...group.filter((member) => member !== lead)].find((member) => (member.rationale ?? member.context ?? "").trim());
  const text = (source?.rationale ?? source?.context ?? "").trim();
  return {
    id: lead.id, description: lead.description, typeLabel: CI_EVENT_TYPE_LABELS[lead.eventType],
    eventDate: lead.eventDate, datePrecision: lead.datePrecision, discoveredAt: group.map((member) => member.createdAt).sort()[0],
    status: reviewStatus(lead),
    evidence: [...evidence.values()],
    aiUnreviewed: group.every((member) => isAutoFiled(member)),
    inDossier: evidence.size > 0,
    futureDated: lead.eventDate > today,
    mentions: group.length,
    alsoDescribedAs: group.filter((member) => member.id !== lead.id && member.description !== lead.description).map((member) => member.description),
    isNew: null,
    implication: text && source ? { text, confidence: source.confidence == null ? null : confidenceWord(source.confidence) } : null,
  };
}
