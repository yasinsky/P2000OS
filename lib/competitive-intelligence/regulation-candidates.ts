/**
 * Scope follows positioning: a regulation becomes a candidate when a company brings it up.
 * Deterministic, so reading candidates costs nothing. Named rules are matched by pattern;
 * a person decides what is tracked. Client-safe: no server imports.
 */

const KNOWN = /\b(CSRD|CSDDD|ESRS|ESEF|UKSEF|EU Taxonomy|SFDR|DORA|NIS2|MiFID(?: II)?|MAR|GDPR|EU AI Act|IFRS(?: S?\d+)?|IAS \d+|ISSB|TCFD|SOX|SBR|KVK|DK-GAAP|Article 8)\b/g;
// Output and filing formats are not regulations, but which ones a company supports predicts the compliant reporting it can deliver.
// A certification or audit report a company holds says how it is run, not what its features support.
const CERTIFICATIONS = /\b(ISO(?:\/IEC)? ?\d{4,5}|SOC ?[123](?: Type I{1,2})?)\b/g;
const FORMATS = /\b(Inline XBRL|iXBRL|XBRL|XHTML|PDF|HTML)\b/g;
/** Other ways a format is written, mapped to the name it is tracked under. */
const FORMAT_CANONICAL: Record<string, string> = { "inline xbrl": "iXBRL" };
const NAMED = /\b((?:[A-Z][\p{L}-]+ ){1,4}(?:Directive|Regulation|Act))\b/gu;

export function regulationSlug(name: string) {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}

export type RegulationKind = "regulation" | "format" | "certification";

export function findRegulations(text: string) {
  const names = new Map<string, { name: string; kind: RegulationKind }>();
  for (const pattern of [KNOWN, NAMED]) {
    for (const match of text.matchAll(pattern)) names.set(regulationSlug(match[1]), { name: match[1], kind: "regulation" });
  }
  for (const match of text.matchAll(FORMATS)) {
    const name = FORMAT_CANONICAL[match[1].toLowerCase()] ?? match[1];
    names.set(regulationSlug(name), { name, kind: "format" });
  }
  for (const match of text.matchAll(CERTIFICATIONS)) names.set(regulationSlug(match[1]), { name: match[1], kind: "certification" });
  return [...names.entries()].map(([slug, found]) => ({ slug, name: found.name, kind: found.kind }));
}

/** The names the patterns already know, so a model can be told to reuse them instead of coining a variant. */
export const KNOWN_REGULATION_NAMES = [
  "CSRD", "CSDDD", "ESRS", "ESEF", "UKSEF", "EU Taxonomy", "SFDR", "DORA", "NIS2", "MiFID II", "MAR", "GDPR", "EU AI Act", "IFRS", "ISSB", "TCFD", "SOX", "SBR", "KVK", "DK-GAAP", "Article 8",
];
export const KNOWN_FORMAT_NAMES = ["iXBRL", "XBRL", "XHTML", "PDF", "HTML"];
export const KNOWN_CERTIFICATION_NAMES = ["ISO 27001", "ISO 27017", "ISO 27018", "SOC 1", "SOC 2"];

export interface RegulationCandidate {
  slug: string;
  name: string;
  kind: RegulationKind;
  mentions: number;
  companies: string[];
  /** Set when AI proposed the name from a statement: the sentence, and the model's confidence. */
  proposal?: { excerpt: string; confidence: number };
  /** A short web-researched explanation with its sources, when one was asked for. */
  research?: { summary: string; sources: Array<{ title: string; url: string }>; /** Other names the explanation mentions. */ involves: string[] };
}

export function regulationCandidates(
  signals: Array<{ statement: string; companyName: string }>,
  decided: ReadonlySet<string>,
): RegulationCandidate[] {
  const found = new Map<string, RegulationCandidate>();
  for (const signal of signals) {
    for (const { slug, name, kind } of findRegulations(signal.statement)) {
      if (decided.has(slug)) continue;
      const entry = found.get(slug) ?? { slug, name, kind, mentions: 0, companies: [] };
      entry.mentions += 1;
      if (!entry.companies.includes(signal.companyName)) entry.companies.push(signal.companyName);
      found.set(slug, entry);
    }
  }
  return [...found.values()].sort((left, right) => right.companies.length - left.companies.length || right.mentions - left.mentions);
}

export interface DecidedRegulation extends RegulationCandidate {
  state: "tracked" | "ignored";
}

/**
 * Names a person already decided on, with what companies say about them and any stored research,
 * so the explanation and sources stay readable after Track or Ignore. Every decided name appears,
 * including ones no current statement mentions (mentions 0).
 */
export function decidedRegulations(
  signals: Array<{ statement: string; companyName: string }>,
  decisions: Array<{ slug: string; name: string; kind: RegulationKind; state: "tracked" | "ignored" }>,
  researchFor: (slug: string) => RegulationCandidate["research"],
): DecidedRegulation[] {
  const seen = new Map(regulationCandidates(signals, new Set()).map((item) => [item.slug, item]));
  return decisions.map((decision) => {
    const found = seen.get(decision.slug);
    return {
      slug: decision.slug, name: decision.name, kind: decision.kind, state: decision.state,
      mentions: found?.mentions ?? 0, companies: found?.companies ?? [], research: researchFor(decision.slug),
    };
  });
}

/** The most-mentioned relation values, for the market dependencies a baseline should surface. */
export function topRelationValues(
  signals: Array<{ relations: Array<{ relationType: string; value: string }> }>,
  relationType: string,
  limit = 8,
) {
  const counts = new Map<string, number>();
  for (const signal of signals) {
    for (const relation of signal.relations) {
      if (relation.relationType === relationType) counts.set(relation.value, (counts.get(relation.value) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1]).slice(0, limit).map(([value, count]) => ({ value, count }));
}
