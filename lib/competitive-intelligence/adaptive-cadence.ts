import type { Cadence } from "./cadence";
import { companyCadence, type PublishingRow } from "./company-cadence";

/**
 * What a source's scan interval would be if it followed how often its place publishes. Report
 * only: nothing here is read by the scheduler, so no source is scanned differently. A source
 * whose interval is not the default 168 hours is treated as set by hand and never recommended a
 * change, because the register does not record who set it.
 */

export const DEFAULT_CADENCE_HOURS = 168;
const MIN_DAYS = 1; // the cron runs once a day, so a shorter interval changes nothing
const MAX_DAYS = 30;
/** Within this share of the current interval, the interval is left alone. */
const KEEP_TOLERANCE = 0.25;

export type ScanAction = "keep" | "shorten" | "lengthen" | "kept_manual" | "no_data";

export interface IntervalRecommendation {
  hours: number;
  reason: string;
}

const clamp = (days: number) => Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(days)));

/** About two looks per publishing gap; sooner after a burst, later after a long quiet. Null until a rhythm is known. */
export function recommendScanInterval(cadence: Pick<Cadence, "status" | "medianGapDays"> | null): IntervalRecommendation | null {
  if (!cadence || cadence.status === "insufficient" || cadence.medianGapDays === null) return null;
  const base = clamp(cadence.medianGapDays / 2);
  if (cadence.status === "burst") return { hours: clamp(base / 2) * 24, reason: "publishing faster than usual" };
  if (cadence.status === "silent") return { hours: clamp(base * 2) * 24, reason: "quiet for longer than usual" };
  return { hours: base * 24, reason: `usually publishes about every ${Math.round(cadence.medianGapDays)} days` };
}

export interface ScanSource {
  id: string;
  companyId: string;
  companyName: string;
  label: string;
  canonicalUrl: string;
  cadenceHours: number;
  enabled: boolean;
}

export interface ScanRecommendation {
  sourceId: string;
  companyName: string;
  label: string;
  url: string;
  currentHours: number;
  recommendedHours: number | null;
  action: ScanAction;
  reason: string;
  /** Scans in a 30-day month at the current and the recommended interval. */
  scansPerMonthNow: number;
  scansPerMonthRecommended: number | null;
}

const perMonth = (hours: number) => Math.round((720 / hours) * 10) / 10;

export function buildScanRecommendations(sources: ScanSource[], rowsByCompany: Map<string, PublishingRow[]>, now: Date): ScanRecommendation[] {
  const sections = new Map<string, ReturnType<typeof companyCadence>["sections"]>();
  const result: ScanRecommendation[] = [];
  for (const source of sources.filter((item) => item.enabled)) {
    if (!sections.has(source.companyId)) sections.set(source.companyId, companyCadence(rowsByCompany.get(source.companyId) ?? [], now).sections);
    const place = sections.get(source.companyId)!.find((section) => section.section === source.canonicalUrl);
    const rec = recommendScanInterval(place?.cadence ?? null);
    const manual = source.cadenceHours !== DEFAULT_CADENCE_HOURS;
    let action: ScanAction;
    if (!rec) action = "no_data";
    else if (manual) action = "kept_manual";
    else if (Math.abs(rec.hours - source.cadenceHours) <= source.cadenceHours * KEEP_TOLERANCE) action = "keep";
    else action = rec.hours < source.cadenceHours ? "shorten" : "lengthen";
    result.push({
      sourceId: source.id, companyName: source.companyName, label: source.label, url: source.canonicalUrl,
      currentHours: source.cadenceHours, recommendedHours: rec?.hours ?? null, action,
      reason: !rec ? "No dated items to measure a rhythm from." : manual ? `Interval was set by hand; ${rec.reason}.` : rec.reason.charAt(0).toUpperCase() + rec.reason.slice(1) + ".",
      scansPerMonthNow: perMonth(source.cadenceHours), scansPerMonthRecommended: rec ? perMonth(rec.hours) : null,
    });
  }
  const order: Record<ScanAction, number> = { shorten: 0, lengthen: 1, keep: 2, kept_manual: 3, no_data: 4 };
  return result.sort((a, b) => order[a.action] - order[b.action] || a.companyName.localeCompare(b.companyName) || a.label.localeCompare(b.label));
}

/** Net scans per month if every recommended change were applied (negative means fewer). */
export function scansPerMonthChange(items: ScanRecommendation[]): number {
  return Math.round(items.filter((item) => item.action === "shorten" || item.action === "lengthen")
    .reduce((sum, item) => sum + ((item.scansPerMonthRecommended ?? item.scansPerMonthNow) - item.scansPerMonthNow), 0) * 10) / 10;
}
