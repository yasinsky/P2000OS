import { normalizeEvidenceText } from "./content";
import { BLOCKED_SEARCH_DOMAINS } from "./search-discovery";
import { regulationSlug, type RegulationKind } from "./regulation-candidates";
import type { TavilySearchResponse } from "./tavily-discovery";
import { normalizePublicUrl } from "./validation";

/**
 * Explains a name the statements only mention, from a web search: what it is, who it applies to,
 * and which formats or filings it involves. The explanation is stored with its sources, labelled
 * as researched, and never changes what is tracked or linked; a person still decides that.
 */

export interface RegulationResearch {
  slug: string;
  name: string;
  summary: string;
  sources: Array<{ title: string; url: string }>;
}

export type RegulationResearchResult =
  | { status: "researched"; research: RegulationResearch }
  | { status: "no_result" };

const SUMMARY_LIMIT = 1_200;
const SOURCE_LIMIT = 5;

export function researchQuery(name: string, kind: RegulationKind) {
  if (kind === "certification") return `"${name}" certification what it covers who needs it`;
  if (kind === "format") return `"${name}" reporting file format use in regulatory filing and digital reporting`;
  return `"${name}" regulation or standard what it requires, who must comply, reporting formats or filings involved`;
}

/** Keeps only what the search returned: a short answer and its public, non-blocked sources. */
export function toResearch(name: string, response: TavilySearchResponse | null): RegulationResearch | null {
  const slug = regulationSlug(name);
  const summary = normalizeEvidenceText(response?.answer ?? "").slice(0, SUMMARY_LIMIT);
  if (!slug || !summary) return null;
  const sources: RegulationResearch["sources"] = [];
  for (const result of response?.results ?? []) {
    if (!result?.url || sources.length >= SOURCE_LIMIT) continue;
    try {
      const url = normalizePublicUrl(result.url);
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
      if (BLOCKED_SEARCH_DOMAINS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) continue;
      if (!sources.some((source) => source.url === url)) sources.push({ title: result.title?.trim() || host, url });
    } catch { /* an unusable address is skipped */ }
  }
  // An explanation nobody can check is not kept.
  return sources.length ? { slug, name, summary, sources } : null;
}

export async function runRegulationResearch(input: {
  name: string;
  kind: RegulationKind;
  search: (query: string) => Promise<TavilySearchResponse | null>;
  save: (research: RegulationResearch) => Promise<void>;
}): Promise<RegulationResearchResult> {
  const research = toResearch(input.name, await input.search(researchQuery(input.name, input.kind)));
  if (!research) return { status: "no_result" };
  await input.save(research);
  return { status: "researched", research };
}
