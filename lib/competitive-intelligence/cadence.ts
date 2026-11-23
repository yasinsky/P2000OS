/**
 * How often a company publishes in one place (a newsroom, a blog, release notes), measured from
 * the dates of what it published, and whether it is publishing faster or slower than usual.
 * Pure functions over dates; nothing here reads or writes the database. This generalizes the
 * regulator rhythm in lib/regulator-schedule.ts, which keeps only a median gap.
 */

const DAY_MS = 86_400_000;

/** Distinct publishing days needed before a rhythm is claimed (four days give three gaps). */
export const CADENCE_MIN_DAYS = 4;
/** A burst needs at least this many new items in the recent window. */
const BURST_MIN_ITEMS = 3;
const BURST_FACTOR = 2;
export const RECENT_WINDOW_DAYS = 30;
/** Silence is a gap well beyond both the usual gap and the longest ordinary one. */
const SILENCE_MEDIAN_FACTOR = 2;

export type CadenceStatus = "insufficient" | "regular" | "burst" | "silent";

export interface Cadence {
  status: CadenceStatus;
  /** Distinct publishing days on record. */
  days: number;
  firstAt: string | null;
  lastAt: string | null;
  /** Usual gap between publishing days, and the longest ordinary gap (90th percentile). Null until measurable. */
  medianGapDays: number | null;
  p90GapDays: number | null;
  /** Whole days from the last item to `now`. */
  daysSinceLast: number | null;
  /** Items in the recent window, and how many the usual rhythm predicts for it. */
  recentItems: number;
  expectedRecent: number | null;
  /** One plain sentence for a person; empty when there is nothing to say. */
  summary: string;
}

const dayOf = (value: string) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.floor(time / DAY_MS) : null;
};

const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

/**
 * `dates` are the dates of published items (several may share a day). Items dated after `now`
 * (an announced event) are not publications and are ignored. `checkedAt` is when the place was
 * last looked at: silence is measured to that moment, because a page nobody has fetched lately
 * says nothing about whether the company went quiet.
 */
export function measureCadence(dates: string[], now: Date, options: { checkedAt?: string | null } = {}): Cadence {
  const today = Math.floor(now.getTime() / DAY_MS);
  const all = dates.map(dayOf).filter((day): day is number => day !== null && day <= today);
  const days = [...new Set(all)].sort((a, b) => a - b);
  const base: Cadence = {
    status: "insufficient", days: days.length, firstAt: days.length ? isoDay(days[0]) : null, lastAt: days.length ? isoDay(days[days.length - 1]) : null,
    medianGapDays: null, p90GapDays: null, daysSinceLast: days.length ? today - days[days.length - 1] : null,
    recentItems: all.filter((day) => today - day < RECENT_WINDOW_DAYS).length, expectedRecent: null, summary: "",
  };
  if (days.length < CADENCE_MIN_DAYS) {
    base.summary = days.length ? `Too few dated items (${days.length}) to describe a rhythm.` : "";
    return base;
  }
  const gaps = days.slice(1).map((day, index) => day - days[index]).sort((a, b) => a - b);
  const median = percentile(gaps, 0.5);
  const p90 = percentile(gaps, 0.9);
  const checked = options.checkedAt ? Math.floor(Date.parse(options.checkedAt) / DAY_MS) : today;
  const lastDay = days[days.length - 1];
  const sinceLast = base.daysSinceLast ?? 0;
  // Days the place was watched without a new item; unknown when the last look is older than the last item.
  const quietFor = Number.isFinite(checked) ? Math.min(today, checked) - lastDay : sinceLast;
  // How many items the usual rhythm predicts in the recent window: window / median gap, scaled by items per publishing day.
  const perDay = all.length / days.length;
  const expected = Math.max(median, 1) > 0 ? (RECENT_WINDOW_DAYS / Math.max(median, 1)) * perDay : 0;
  let status: CadenceStatus = "regular";
  if (quietFor > Math.max(p90, SILENCE_MEDIAN_FACTOR * median) && quietFor >= 14) status = "silent";
  else if (base.recentItems >= BURST_MIN_ITEMS && base.recentItems >= BURST_FACTOR * expected) status = "burst";
  const every = median < 1.5 ? "about daily" : median < 10 ? `about every ${Math.round(median)} days` : median < 45 ? `about every ${Math.round(median / 7)} weeks` : `about every ${Math.round(median / 30)} months`;
  const summary = status === "silent" ? `Usually publishes ${every}; nothing new for ${quietFor} days when last checked.`
    : status === "burst" ? `Usually publishes ${every}; ${base.recentItems} items in the last ${RECENT_WINDOW_DAYS} days, about ${Math.round(expected * 10) / 10} expected.`
    : `Publishes ${every}; last item ${sinceLast} day${sinceLast === 1 ? "" : "s"} ago.`;
  return { ...base, status, medianGapDays: Math.round(median * 10) / 10, p90GapDays: Math.round(p90 * 10) / 10, expectedRecent: Math.round(expected * 10) / 10, summary };
}
