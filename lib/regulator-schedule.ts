// Background scan cadence for regulators. Pure functions: the daily Cron Trigger and the Regulators
// view both use them, so what the page says is what the scheduler does.

export const SCAN_CADENCES = ["off", "daily", "weekly", "automatic"] as const;
export type ScanCadence = (typeof SCAN_CADENCES)[number];

export const SCAN_CADENCE_LABEL: Record<ScanCadence, string> = { off: "Off", daily: "Every day", weekly: "Every week", automatic: "Automatic" };
export const SCAN_CADENCE_HINT: Record<ScanCadence, string> = {
  off: "No background scanning",
  daily: "Scans all sources daily",
  weekly: "Scans all sources weekly",
  automatic: "Scans as often as this regulator usually publishes",
};

export function isScanCadence(value: unknown): value is ScanCadence {
  return typeof value === "string" && (SCAN_CADENCES as readonly string[]).includes(value);
}

const DAY_MS = 86_400_000;
const MIN_AUTOMATIC_DAYS = 1;
const MAX_AUTOMATIC_DAYS = 14;
/** Used by Automatic until there are enough past updates to measure a rhythm. */
export const AUTOMATIC_FALLBACK_DAYS = 7;
/** Update dates needed before Automatic trusts its own median (three dates give two gaps). */
export const AUTOMATIC_MIN_DATES = 3;
/** The cron fires once a day at a fixed time; allow for it landing a little early against the last run. */
const DUE_TOLERANCE_MS = 3_600_000;

/** Median gap between distinct update days, clamped to 1-14 days. Null when the history is too short. */
export function automaticIntervalDays(updateDates: string[]): number | null {
  const days = [...new Set(updateDates.map((value) => Date.parse(value)).filter(Number.isFinite).map((time) => Math.floor(time / DAY_MS)))].sort((a, b) => a - b);
  if (days.length < AUTOMATIC_MIN_DATES) return null;
  const gaps = days.slice(1).map((day, index) => day - days[index]);
  const sorted = [...gaps].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.min(MAX_AUTOMATIC_DAYS, Math.max(MIN_AUTOMATIC_DAYS, Math.round(median)));
}

/** Days between scheduled scans, or null when scanning is off. */
export function scanIntervalDays(cadence: ScanCadence, updateDates: string[] = []): number | null {
  if (cadence === "off") return null;
  if (cadence === "daily") return 1;
  if (cadence === "weekly") return 7;
  return automaticIntervalDays(updateDates) ?? AUTOMATIC_FALLBACK_DAYS;
}

/** When the next scheduled scan can run; null when off. A regulator never scheduled-scanned is due now. */
export function nextScheduledScanAt(cadence: ScanCadence, lastRunAt: string | null, now: Date, updateDates: string[] = []): Date | null {
  const interval = scanIntervalDays(cadence, updateDates);
  if (interval === null) return null;
  const last = lastRunAt ? Date.parse(lastRunAt) : NaN;
  if (!Number.isFinite(last)) return now;
  return new Date(last + interval * DAY_MS - DUE_TOLERANCE_MS);
}

export function isScanDue(cadence: ScanCadence, lastRunAt: string | null, now: Date, updateDates: string[] = []): boolean {
  const next = nextScheduledScanAt(cadence, lastRunAt, now, updateDates);
  return next !== null && next.getTime() <= now.getTime();
}

/** The truthful one-liner for a card: "Every day", or "Automatic (every 3 days)". */
export function describeCadence(cadence: ScanCadence, updateDates: string[] = []): string {
  if (cadence !== "automatic") return SCAN_CADENCE_LABEL[cadence];
  const measured = automaticIntervalDays(updateDates);
  if (measured === null) return `Automatic (weekly until ${AUTOMATIC_MIN_DATES} updates are on record)`;
  return `Automatic (every ${measured} day${measured === 1 ? "" : "s"})`;
}

/** The Cron Trigger fires once a day at this UTC hour (wrangler.jsonc triggers.crons). */
export const CRON_HOUR_UTC = 5;

/** The first cron run strictly after `after`. */
export function nextCronRunAfter(after: Date): Date {
  const run = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate(), CRON_HOUR_UTC));
  if (run.getTime() <= after.getTime()) run.setUTCDate(run.getUTCDate() + 1);
  return run;
}

/** When a scheduled scan will actually run next: the first cron run once the regulator is due. Null when off. */
export function nextScheduledScanRun(cadence: ScanCadence, lastRunAt: string | null, now: Date, updateDates: string[] = []): Date | null {
  const eligible = nextScheduledScanAt(cadence, lastRunAt, now, updateDates);
  if (!eligible) return null;
  // Eligible "now" (never scanned) still waits for the next cron run; a later eligibility waits for the cron after it.
  const from = eligible.getTime() <= now.getTime() ? now : new Date(eligible.getTime() - 1);
  return nextCronRunAfter(from);
}
