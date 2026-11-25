/**
 * Market vocabulary for the geo-affinity layer (migration 0060). Dependency-free so client
 * components can import it. A market is global, a region or a country; a country can sit in
 * several regions. Stored rows keep only the id, so the tree can grow without a migration.
 */

export type CiMarketKind = "global" | "region" | "country" | "subnational";

export type CiMarket = {
  id: string;
  kind: CiMarketKind;
  name: string;
  /** Parent ids, nearest first. Every non-global market reaches "global". */
  parents: readonly string[];
  /** Extra names, including local-language ones. Matched case-insensitively as whole words. */
  aliases?: readonly string[];
};

const R = (id: string, name: string, parents: string[], aliases: string[] = []): CiMarket => ({ id, kind: "region", name, parents, aliases });
const C = (id: string, name: string, parents: string[], aliases: string[] = []): CiMarket => ({ id, kind: "country", name, parents, aliases });

export const CI_MARKETS: readonly CiMarket[] = [
  { id: "global", kind: "global", name: "Global", parents: [], aliases: ["worldwide", "globally", "international"] },
  R("na", "North America", ["global"]),
  R("latam", "Latin America", ["global"], ["latin america", "latam"]),
  R("emea", "EMEA", ["global"]),
  R("eu", "European Union", ["emea"], ["eu", "european union"]),
  R("europe", "Europe", ["emea"], []),
  R("eea", "European Economic Area", ["europe"], ["eea"]),
  R("dach", "DACH", ["eu"], ["dach"]),
  R("nordics", "Nordics", ["europe"], ["nordic", "nordics", "norden"]),
  R("benelux", "Benelux", ["eu"], ["benelux"]),
  R("uki", "UK & Ireland", ["europe"], ["uk&i", "uk and ireland"]),
  R("mea", "Middle East & Africa", ["emea"]),
  R("apac", "Asia-Pacific", ["global"], ["apac", "asia pacific", "asia-pacific"]),
  R("anz", "Australia & New Zealand", ["apac"], ["anz"]),
  C("us", "United States", ["na"], ["usa", "u.s.", "united states", "america"]),
  C("ca", "Canada", ["na"], []),
  C("mx", "Mexico", ["latam", "na"], ["méxico"]),
  C("br", "Brazil", ["latam"], ["brasil"]),
  C("gb", "United Kingdom", ["uki"], ["uk", "u.k.", "united kingdom", "britain", "england"]),
  C("ie", "Ireland", ["uki", "eu"], ["éire"]),
  C("de", "Germany", ["dach", "eu"], ["deutschland"]),
  C("at", "Austria", ["dach", "eu"], ["österreich"]),
  C("ch", "Switzerland", ["dach", "europe"], ["schweiz", "suisse", "svizzera"]),
  C("fr", "France", ["eu"], []),
  C("es", "Spain", ["eu"], ["españa"]),
  C("it", "Italy", ["eu"], ["italia"]),
  C("pt", "Portugal", ["eu"]),
  C("nl", "Netherlands", ["benelux", "eu"], ["nederland", "holland"]),
  C("be", "Belgium", ["benelux", "eu"], ["belgique", "belgië"]),
  C("lu", "Luxembourg", ["benelux", "eu"]),
  C("pl", "Poland", ["eu"], ["polska"]),
  C("se", "Sweden", ["nordics", "eu"], ["sverige"]),
  C("no", "Norway", ["nordics", "eea"], ["norge"]),
  C("dk", "Denmark", ["nordics", "eu"], ["danmark"]),
  C("fi", "Finland", ["nordics", "eu"], ["suomi"]),
  C("au", "Australia", ["anz"], []),
  C("nz", "New Zealand", ["anz"], ["aotearoa"]),
  C("jp", "Japan", ["apac"], []),
  C("sg", "Singapore", ["apac"]),
  C("in", "India", ["apac"], []),
  C("ae", "United Arab Emirates", ["mea"], ["uae"]),
  C("za", "South Africa", ["mea"]),
  { id: "us-ca", kind: "subnational", name: "California", parents: ["us"], aliases: ["california"] },
];

const BY_ID = new Map(CI_MARKETS.map((m) => [m.id, m]));

export function getMarket(id: string): CiMarket | undefined {
  return BY_ID.get(id);
}

export function isMarketId(id: string): boolean {
  return BY_ID.has(id);
}

export function marketLabel(id: string): string {
  return BY_ID.get(id)?.name ?? id;
}

/** Every market above `id`, nearest first, without duplicates and excluding `id` itself. */
export function ancestors(id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  const queue = [...(BY_ID.get(id)?.parents ?? [])];
  while (queue.length) {
    const next = queue.shift() as string;
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
    queue.push(...(BY_ID.get(next)?.parents ?? []));
  }
  return out;
}

/** True when the two markets are the same or one contains the other. */
export function overlaps(a: string, b: string): boolean {
  return a === b || ancestors(a).includes(b) || ancestors(b).includes(a);
}

/** True when `market` is `scope` or sits inside it ("de" is within "eu"; everything is within "global"). */
export function isWithin(market: string, scope: string): boolean {
  return market === scope || ancestors(market).includes(scope);
}

/** Roll a set of markets up to the markets that are not already covered by another in the set. */
export function minimalCover(ids: readonly string[]): string[] {
  const unique = [...new Set(ids)];
  return unique.filter((id) => !unique.some((other) => other !== id && isWithin(id, other)));
}

const norm = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

const NAME_INDEX = (() => {
  const index = new Map<string, string>();
  for (const market of CI_MARKETS) {
    for (const name of [market.id.length > 2 ? market.id : "", market.name, ...(market.aliases ?? [])]) {
      const key = norm(name);
      if (key && !index.has(key)) index.set(key, market.id);
    }
  }
  return index;
})();

/** Exact (whole-string) name lookup: "Deutschland" -> "de". Two-letter ids also match as ISO codes. */
export function resolveMarketName(text: string): string | null {
  const key = norm(text).replace(/[.,;:]+$/g, "");
  if (!key) return null;
  const byName = NAME_INDEX.get(key);
  if (byName) return byName;
  return key.length === 2 && BY_ID.get(key)?.kind === "country" ? key : null;
}

/**
 * Find markets named inside free text. Whole-word and case-insensitive, except two-letter
 * tokens and short aliases, which must be written in capitals so "in", "it", "de" and "no"
 * in running prose are not read as India, Italy, Germany or Norway.
 */
export function findMarketMentions(text: string): { marketId: string; matched: string }[] {
  const found = new Map<string, string>();
  const names = [...NAME_INDEX.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [name, id] of names) {
    if (name.length < 2) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");
    for (const match of text.matchAll(pattern)) {
      const raw = match[0];
      if (name.length <= 3 && raw !== raw.toUpperCase() && !/^[A-Z][a-z]+$/.test(raw)) continue;
      if (name.length <= 3 && raw === raw.toLowerCase()) continue;
      if (!found.has(id)) found.set(id, raw);
    }
  }
  return [...found].map(([marketId, matched]) => ({ marketId, matched }));
}
