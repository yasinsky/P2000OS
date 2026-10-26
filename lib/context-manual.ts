import type { CiInsight } from "./competitive-intelligence/types";

// The manual and rule-derived parts of the Context view. Nothing here is AI-scored:
// placements and axis labels are a person's view, claim strength is a count bucket,
// and campaign hooks reuse recommended actions that insights already carry.

export const DEFAULT_AXES = { xLabel: "Price: budget → premium", yLabel: "Capability: basic → advanced" } as const;
export const MAX_AXIS_LABEL = 40;
export const MAX_POINT_TITLE = 120;
export const MAX_POINT_BODY = 1000;

export type Axes = { xLabel: string; yLabel: string };
export function positioningMapKey(axes: Axes & { xSlug?: string | null; ySlug?: string | null; revision?: string }) {
  return JSON.stringify([axes.xLabel, axes.yLabel, axes.xSlug ?? null, axes.ySlug ?? null, axes.revision ?? "legacy"]);
}
export const DEFAULT_MAP_KEY = positioningMapKey(DEFAULT_AXES);
export const CURRENT_MAP_KEY_SQL = `COALESCE((SELECT json_array(x_label, y_label, x_axis_slug, y_axis_slug, revision) FROM ci_positioning_axes WHERE id = 1), '${DEFAULT_MAP_KEY}')`;
export type Placement = { companyId: string; x: number; y: number };
export type ThinkingPoint = { id: string; title: string; body: string };

/** Clamp to the 0-100 grid and round to a whole number; null when not a finite number. */
export function normalisePercent(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(number)) return null;
  return Math.round(Math.min(100, Math.max(0, number)));
}

/** Axis labels: trimmed, bounded, never empty (an empty label falls back to the default). */
export function normaliseAxes(input: { xLabel?: unknown; yLabel?: unknown }): Axes {
  const clean = (value: unknown, fallback: string) => {
    const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, MAX_AXIS_LABEL) : "";
    return text || fallback;
  };
  return { xLabel: clean(input.xLabel, DEFAULT_AXES.xLabel), yLabel: clean(input.yLabel, DEFAULT_AXES.yLabel) };
}

export function normalisePoint(input: { title?: unknown; body?: unknown }): { title: string; body: string } | null {
  const title = typeof input.title === "string" ? input.title.trim().replace(/\s+/g, " ").slice(0, MAX_POINT_TITLE) : "";
  if (!title) return null;
  const body = typeof input.body === "string" ? input.body.trim().slice(0, MAX_POINT_BODY) : "";
  return { title, body };
}

export const CLAIM_STRENGTH_WORDS = ["None", "Weak", "Moderate", "Strong"] as const;

/**
 * Claim strength 0-3 for one company on one theme, from the number of captured
 * evidence items tagged with that theme: 0 none, 1 weak (1-2), 2 moderate (3-5),
 * 3 strong (6 or more). A count bucket, never a model rating.
 */
export function claimStrength(evidenceCount: number): 0 | 1 | 2 | 3 {
  if (evidenceCount <= 0) return 0;
  if (evidenceCount <= 2) return 1;
  if (evidenceCount <= 5) return 2;
  return 3;
}

export const CLAIM_STRENGTH_RULE = "Claim strength is counted, not rated: 0 none, 1 weak (1–2 evidence items on the theme), 2 moderate (3–5), 3 strong (6 or more).";

export type CampaignHook = { id: string; companyId: string; companyName: string; title: string; angle: string; confidence: number; insightId: string };

/**
 * Hooks come from insights' recommended actions: one hook per action, against the
 * insight's company, carrying that insight's confidence. Highest confidence first,
 * repeated actions on the same company collapse to one.
 */
export function deriveCampaignHooks(insights: Pick<CiInsight, "id" | "companyId" | "companyName" | "title" | "recommendedActions" | "confidence">[], limit = 8): CampaignHook[] {
  const seen = new Set<string>();
  const hooks: CampaignHook[] = [];
  for (const insight of insights) {
    insight.recommendedActions.forEach((action, index) => {
      const text = action.trim();
      const key = `${insight.companyId}|${text.toLowerCase()}`;
      if (!text || seen.has(key)) return;
      seen.add(key);
      hooks.push({ id: `${insight.id}:${index}`, companyId: insight.companyId, companyName: insight.companyName, title: text, angle: insight.title, confidence: insight.confidence, insightId: insight.id });
    });
  }
  return hooks.sort((left, right) => right.confidence - left.confidence).slice(0, limit);
}

/** Confidence (0-100) in words, matching the wireframe's High / Medium / Low pill. */
export function confidenceWord(confidence: number): "High" | "Medium" | "Low" {
  return confidence >= 70 ? "High" : confidence >= 40 ? "Medium" : "Low";
}

// Upserts shared by the repository and the tests. Placing a company again moves it; no history is kept.
export const PLACEMENT_UPSERT_SQL = `INSERT INTO ci_positioning_placements (company_id, x, y, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(company_id) DO UPDATE SET x = excluded.x, y = excluded.y, updated_at = excluded.updated_at`;
export const AXES_UPSERT_SQL = `INSERT INTO ci_positioning_axes (id, x_label, y_label, updated_at) VALUES (1, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET x_label = excluded.x_label, y_label = excluded.y_label, x_axis_slug = NULL, y_axis_slug = NULL, updated_at = excluded.updated_at`;
export const THINKING_POINT_UPSERT_SQL = `INSERT INTO ci_thinking_points (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = excluded.updated_at`;
