/**
 * Where the well-known regulations are enforced (market ids from markets.ts). Keyed by the same
 * slug as ci_regulations. A name not listed here has no territory until a person or a researched
 * proposal sets one: unknown stays unknown rather than defaulting to a guess.
 * Certifications and formats (ISO 27001, SOC 2, iXBRL) are international standards, not laws:
 * they have no territory and are deliberately absent.
 */
import { regulationSlug } from "./regulation-candidates";

const TERRITORIES: Record<string, string[]> = {
  CSRD: ["eu"], CSDDD: ["eu"], ESRS: ["eu"], ESEF: ["eu"], "EU Taxonomy": ["eu"], SFDR: ["eu"], DORA: ["eu"], NIS2: ["eu"],
  "MiFID II": ["eu"], MAR: ["eu"], GDPR: ["eea"], "EU AI Act": ["eu"],
  UKSEF: ["gb"], SOX: ["us"], SBR: ["nl"], KVK: ["nl"], "DK-GAAP": ["dk"],
};

const BY_SLUG = new Map(Object.entries(TERRITORIES).map(([name, markets]) => [regulationSlug(name), markets]));

export function knownTerritories(slugOrName: string): string[] {
  return BY_SLUG.get(regulationSlug(slugOrName)) ?? [];
}

export const KNOWN_TERRITORY_ROWS = [...BY_SLUG].flatMap(([slug, markets]) => markets.map((marketId) => ({ slug, marketId })));
