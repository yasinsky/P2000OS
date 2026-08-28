const DAY_MS = 86_400_000;
const MAX_CUSTOM_DAYS = 366;

export type CostRangePreset = "week" | "14d" | "30d" | "3m" | "custom";
export type CostComparisonMode = "none" | "previous" | "custom";

export type CostPeriod = {
  start: Date;
  endExclusive: Date;
  startInput: string;
  endInput: string;
  label: string;
};

export type CostPeriodSelection = {
  preset: CostRangePreset;
  comparisonMode: CostComparisonMode;
  current: CostPeriod;
  comparison: CostPeriod | null;
};

type CostPeriodParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function utcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function inputDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function parseInputDate(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && inputDate(date) === value ? date : null;
}

function labelFor(start: Date, endInclusive: Date) {
  const format = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: start.getUTCFullYear() === endInclusive.getUTCFullYear() ? undefined : "numeric",
    timeZone: "UTC",
  });
  const endFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return `${format.format(start)} – ${endFormat.format(endInclusive)}`;
}

function period(start: Date, endInclusive: Date): CostPeriod {
  const endExclusive = new Date(endInclusive.getTime() + DAY_MS);
  return {
    start,
    endExclusive,
    startInput: inputDate(start),
    endInput: inputDate(endInclusive),
    label: labelFor(start, endInclusive),
  };
}

function presetPeriod(preset: Exclude<CostRangePreset, "custom">, now: Date) {
  const today = utcDay(now);
  if (preset === "14d" || preset === "30d" || preset === "3m") {
    const days = preset === "14d" ? 14 : preset === "30d" ? 30 : 90;
    return period(new Date(today.getTime() - (days - 1) * DAY_MS), today);
  }
  if (preset === "week") {
    const mondayOffset = (today.getUTCDay() + 6) % 7;
    return period(new Date(today.getTime() - mondayOffset * DAY_MS), today);
  }
  return period(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), today);
}

function customPeriod(startValue: string | undefined, endValue: string | undefined, fallback: CostPeriod) {
  const start = parseInputDate(startValue);
  const end = parseInputDate(endValue);
  const days = start && end ? ((end.getTime() - start.getTime()) / DAY_MS) + 1 : 0;
  return start && end && start <= end && days <= MAX_CUSTOM_DAYS ? period(start, end) : fallback;
}

function previousPeriod(current: CostPeriod) {
  const duration = current.endExclusive.getTime() - current.start.getTime();
  const previousEnd = new Date(current.start.getTime() - DAY_MS);
  return period(new Date(current.start.getTime() - duration), previousEnd);
}

export function resolveCostPeriodSelection(params: CostPeriodParams, now = new Date()): CostPeriodSelection {
  const requestedPreset = single(params.range);
  const preset: CostRangePreset = requestedPreset === "14d" || requestedPreset === "30d"
    || requestedPreset === "week" || requestedPreset === "3m" || requestedPreset === "custom"
    ? requestedPreset
    : "30d";
  const defaultPeriod = presetPeriod("30d", now);
  const current = preset === "custom"
    ? customPeriod(single(params.start), single(params.end), defaultPeriod)
    : presetPeriod(preset, now);

  const requestedComparison = single(params.compare);
  const comparisonMode: CostComparisonMode = requestedComparison === "none" || requestedComparison === "custom"
    ? requestedComparison
    : "previous";
  const comparison = comparisonMode === "none"
    ? null
    : comparisonMode === "custom"
      ? customPeriod(single(params.compareStart), single(params.compareEnd), previousPeriod(current))
      : previousPeriod(current);

  return { preset, comparisonMode, current, comparison };
}

export function percentChange(current: number, comparison: number) {
  if (comparison === 0) return current === 0 ? 0 : null;
  return ((current - comparison) / Math.abs(comparison)) * 100;
}
