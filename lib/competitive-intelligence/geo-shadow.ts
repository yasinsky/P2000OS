import { tableExists } from "../table-exists";
import { D1GeoRepository } from "./geo-repository";
import { inferAffinities, type GeoCandidate } from "./geo-signals";
import { resolveLanguage } from "./languages";

/**
 * Records where a new evidence version is aimed and what language it is in (migration 0060).
 * Deterministic only: URL, text and the company's declared markets; no model call. Observation
 * only: any failure is swallowed so evidence capture is never affected. `GEO_LAYER=off` is the
 * kill switch.
 */

// Inference runs inside the ingestion request, so long pages are cut well below the capture limit.
export const GEO_MAX_CHARS = 60_000;

/** Bump when the inference ladder changes so a backfill can revisit earlier work. */
export const GEO_LADDER_VERSION = "1.0.0";

export function geoLayerEnabled(env: Record<string, string | undefined> | undefined = globalThis.process?.env) {
  return env?.GEO_LAYER?.trim().toLowerCase() !== "off";
}

export type GeoShadowEvidence = {
  id: string;
  companyId: string;
  canonicalUrl: string | null;
  originalUrl: string | null;
  language: string | null;
  normalizedContent: string;
};

export async function recordGeoShadow(db: D1Database, evidence: GeoShadowEvidence, now: string, env?: Record<string, string | undefined>) {
  try {
    if (!geoLayerEnabled(env) || !(await tableExists(db, "ci_geo_affinities"))) return false;
    const repo = new D1GeoRepository(db);
    const text = evidence.normalizedContent.slice(0, GEO_MAX_CHARS);

    const language = resolveLanguage([evidence.language], text);
    if (language) await repo.saveEvidenceLanguage(evidence.id, language, now);

    let companyMarkets: string[] = [];
    if (await tableExists(db, "ci_company_markets")) {
      const { results } = await db.prepare("SELECT DISTINCT market_id FROM ci_company_markets WHERE company_id = ? AND role IN ('hq','operates','targets')")
        .bind(evidence.companyId).all<{ market_id: string }>();
      companyMarkets = results.map((row) => row.market_id);
    }
    const candidates = inferAffinities({ text, url: evidence.canonicalUrl ?? evidence.originalUrl, companyMarkets, companyName: evidence.companyId });
    await repo.saveCandidates("evidence", evidence.id, candidates, now);
    await repo.markProcessed("evidence", evidence.id, GEO_LADDER_VERSION, now);
    return true;
  } catch (error) {
    if (globalThis.process?.env?.GEO_DEBUG) console.error(error);
    return false;
  }
}

export type SignalGeoInput = {
  statement: string;
  excerpts: string[];
  /** Free-text values of the signal's geography relations. */
  geography: string[];
  evidenceIds: string[];
};

/**
 * Candidates for one signal: its own text and geography relations, plus what the cited evidence
 * pages already carry (locale path, ccTLD). The company prior and manual rows are not inherited.
 */
export function signalGeoCandidates(
  input: SignalGeoInput,
  evidenceAffinities: Map<string, { marketId: string; relation: GeoCandidate["relation"]; cue: GeoCandidate["cue"]; strength: GeoCandidate["strength"]; matchedText: string | null; state?: string }[]>,
): GeoCandidate[] {
  const text = [input.statement, ...input.excerpts].join(" ");
  const own = inferAffinities({ text, geographyRelations: input.geography.map((value) => ({ value, evidenceText: text })) });
  const inherited: GeoCandidate[] = input.evidenceIds.flatMap((id) => evidenceAffinities.get(id) ?? [])
    .filter((a) => a.state !== "rejected" && a.cue !== "manual" && a.cue !== "company_prior" && (a.relation === "targets" || a.relation === "applies_in"))
    .map((a) => ({ marketId: a.marketId, relation: a.relation, cue: a.cue, strength: a.strength, matchedText: a.matchedText ?? "", origin: "rule" as const }));
  const seen = new Set<string>();
  return [...own, ...inherited].filter((c) => {
    const key = `${c.marketId}|${c.relation}|${c.cue}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}
