import { CI_MARKETS, isMarketId, isWithin, marketLabel } from "./competitive-intelligence/markets";
import { geoFilterParam, parseGeoFilter, type CiGeoStrength, type ResolvedAffinity } from "./competitive-intelligence/geo-signals";

/** URL param for the market filter. `market` is already taken (it hides regulator context). */
export const GEO_PARAM = "geo";

export const parseGeoParam = (value: string | string[] | null | undefined) => parseGeoFilter(value, isMarketId);
export { geoFilterParam };

/** Options for the filter select: the cross-cutting states first, then regions, then countries. */
export function geoFilterOptions() {
  const regions = CI_MARKETS.filter((m) => m.kind === "region").map((m) => ({ id: m.id, label: m.name })).sort((a, b) => a.label.localeCompare(b.label));
  const countries = CI_MARKETS.filter((m) => m.kind === "country" || m.kind === "subnational").map((m) => ({ id: m.id, label: m.name })).sort((a, b) => a.label.localeCompare(b.label));
  return {
    states: [{ id: "global", label: "Global (stated as worldwide)" }, { id: "unknown", label: "Market not identified" }],
    regions,
    countries,
  };
}

/** Every market id inside any of the scopes, for a SQL prefilter ("eu" includes "de" and "fr"). */
export function expandGeoScopes(scopes: readonly string[]): string[] {
  const real = scopes.filter((s) => s !== "unknown");
  // "global" means stated as worldwide; it is not a region that contains every country.
  return CI_MARKETS.filter((m) => real.some((s) => (s === "global" ? m.id === "global" : isWithin(m.id, s)))).map((m) => m.id);
}

export type GeoDescription = { label: string; tone: "neutral" | "info" | "success" | "warning"; hint: string };

const STRENGTH_WORD: Record<CiGeoStrength, string> = { strong: "stated or structural", moderate: "indicated", weak: "weak hint" };

const CUE_WORD: Record<string, string> = {
  explicit_statement: "stated in the text", locale_path: "locale in the page address", regulation_territory: "where the regulation applies",
  currency: "currency", timezone: "time zone", spelling: "spelling", tld: "country domain", company_prior: "company's home market (prior only)",
  ai_relation: "named in the content", manual: "set by a reviewer",
};

/** One short label plus a plain-language reason, so a weak or conflicting reading is never shown as fact. */
export function describeAffinity(resolved: ResolvedAffinity): GeoDescription {
  if (resolved.status === "unknown") return { label: "Market not identified", tone: "neutral", hint: "No usable cue. Not the same as global." };
  const names = resolved.markets.map(marketLabel);
  const why = `${STRENGTH_WORD[resolved.strength]}: ${resolved.cues.map((c) => CUE_WORD[c] ?? c).join(", ")}`;
  if (resolved.status === "global") return { label: "Global", tone: resolved.strength === "weak" ? "neutral" : "success", hint: why };
  if (resolved.status === "conflicting") return { label: `Mixed: ${names.join(" / ")}`, tone: "warning", hint: `Cues point to different markets (${why}).` };
  const shown = names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
  return { label: resolved.strength === "weak" ? `Possibly ${shown}` : shown, tone: resolved.strength === "strong" ? "info" : "neutral", hint: why };
}
