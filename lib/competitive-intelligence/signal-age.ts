/**
 * Dates a signal on the clocks that actually exist, and says whether the page still carries it.
 * A signal has no date of its own, and "when we first fetched it" is not "when it was published":
 * the two are kept apart so a claim is never described as older or newer than the evidence shows.
 * Pure functions over rows read elsewhere; nothing here touches the database.
 */

const DAY_MS = 86_400_000;

/** Whether the page a signal was read from still says it. */
export type SignalPresence =
  /** The cited version is the newest one fetched from its source, so it was there at the last look. */
  | "latest"
  /** A newer version of the source exists and still contains the quoted text. */
  | "still_present"
  /** A newer version of the source exists and no longer contains the quoted text. */
  | "gone"
  /** No source to compare with (a manual upload, an email) or the quote cannot be matched. */
  | "unknown";

export interface SignalOccurrence {
  evidenceId: string;
  publishedAt: string | null;
  /** When the cited version was fetched. */
  retrievedAt: string;
  presence: SignalPresence;
  /** When the source was last fetched, for "latest" and "still_present"; null otherwise. */
  confirmedAt: string | null;
}

/**
 * current: a cited page still says it. missing: every cited page was fetched again and the quoted
 * text is not in the latest capture. That is not proof of withdrawal: a feed rotates, a page can
 * render differently or be captured short. unverified: nothing to compare with.
 */
export type SignalStatus = "current" | "missing" | "unverified";

export interface SignalAge {
  /** Earliest publication date among the cited evidence; null when none is dated. */
  firstPublishedAt: string | null;
  /** First time we fetched a page that says it. */
  firstSeenAt: string | null;
  /** Last time we fetched a page that still says it. */
  lastConfirmedAt: string | null;
  /** Which clock the age uses: the publication date, or (a floor) the first fetch. */
  datedBy: "published" | "observed" | null;
  /** Whole days since the date in `datedBy`. When observed, the claim is at least this old. */
  ageDays: number | null;
  status: SignalStatus;
  occurrenceCount: number;
}

const time = (value: string | null) => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

const earliest = (values: Array<string | null>) => values.filter((value) => time(value) !== null).sort((a, b) => time(a)! - time(b)!)[0] ?? null;
const latest = (values: Array<string | null>) => values.filter((value) => time(value) !== null).sort((a, b) => time(b)! - time(a)!)[0] ?? null;

export function signalAge(occurrences: SignalOccurrence[], now: Date): SignalAge {
  const firstPublishedAt = earliest(occurrences.map((item) => item.publishedAt));
  const firstSeenAt = earliest(occurrences.map((item) => item.retrievedAt));
  const present = occurrences.filter((item) => item.presence === "latest" || item.presence === "still_present");
  const lastConfirmedAt = latest(present.map((item) => item.confirmedAt ?? item.retrievedAt));
  const datedBy = firstPublishedAt ? "published" : firstSeenAt ? "observed" : null;
  const since = time(firstPublishedAt ?? firstSeenAt);
  const status: SignalStatus = present.length ? "current"
    : occurrences.length && occurrences.every((item) => item.presence === "gone") ? "missing"
    : "unverified";
  return {
    firstPublishedAt, firstSeenAt, lastConfirmedAt, datedBy,
    ageDays: since === null ? null : Math.max(0, Math.floor((now.getTime() - since) / DAY_MS)),
    status, occurrenceCount: occurrences.length,
  };
}

/** A phrase a person can read: "published 14 months ago", "first seen 9 days ago or earlier". */
export function describeSignalAge(age: SignalAge): string {
  if (age.ageDays === null || !age.datedBy) return "No date on record";
  const days = age.ageDays;
  const span = days < 1 ? "today" : days < 45 ? `${days} day${days === 1 ? "" : "s"} ago` : days < 540 ? `${Math.round(days / 30)} months ago` : `${Math.round(days / 365)} years ago`;
  const base = age.datedBy === "published" ? `Published ${span}` : `First seen ${span}, possibly earlier`;
  return age.status === "missing" ? `${base}; not in the latest capture of the page` : base;
}
