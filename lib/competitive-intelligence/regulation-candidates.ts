/**
 * Scope follows positioning: a regulation becomes a candidate when a company brings it up.
 * Deterministic, so reading candidates costs nothing. Named rules are matched by pattern;
 * a person decides what is tracked. Client-safe: no server imports.
 */

const KNOWN = /\b(CSRD|CSDDD|ESRS|ESEF|UKSEF|EU Taxonomy|SFDR|DORA|NIS2|MiFID(?: II)?|MAR|GDPR|EU AI Act|IFRS(?: S?\d+)?|IAS \d+|ISSB|TCFD|SOX|SBR|DK-GAAP|Article 8|XBRL|iXBRL)\b/g;
const NAMED = /\b((?:[A-Z][\p{L}-]+ ){1,4}(?:Directive|Regulation|Act))\b/gu;

export function regulationSlug(name: string) {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}

export function findRegulations(text: string) {
  const names = new Map<string, string>();
  for (const pattern of [KNOWN, NAMED]) {
    for (const match of text.matchAll(pattern)) names.set(regulationSlug(match[1]), match[1]);
  }
  return [...names.entries()].map(([slug, name]) => ({ slug, name }));
}

export interface RegulationCandidate {
  slug: string;
  name: string;
  mentions: number;
  companies: string[];
  /** Set when AI proposed the name from a statement: the sentence, and the model's confidence. */
  proposal?: { excerpt: string; confidence: number };
}

export function regulationCandidates(
  signals: Array<{ statement: string; companyName: string }>,
  decided: ReadonlySet<string>,
): RegulationCandidate[] {
  const found = new Map<string, RegulationCandidate>();
  for (const signal of signals) {
    for (const { slug, name } of findRegulations(signal.statement)) {
      if (decided.has(slug)) continue;
      const entry = found.get(slug) ?? { slug, name, mentions: 0, companies: [] };
      entry.mentions += 1;
      if (!entry.companies.includes(signal.companyName)) entry.companies.push(signal.companyName);
      found.set(slug, entry);
    }
  }
  return [...found.values()].sort((left, right) => right.companies.length - left.companies.length || right.mentions - left.mentions);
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
