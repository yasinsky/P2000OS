import { isMentionOnly, listCompanyProducts } from "./company-products";
import { productUrlKey } from "./company-product-overrides";
import { FORMAT_ALIASES, matchEntities, REGULATION_ALIASES, type EntityMatch, type MatchEntity } from "./entity-match";
import type { RegulationKind } from "./regulation-candidates";
import type { D1EntityRepository } from "./entity-repository";
import type { CiCompany } from "./types";

/**
 * Writes the links from a company's signals, events and knowledge items to its products,
 * accepted partners and the regulations a person tracks. Rules only: no model is called, a link records the words that matched,
 * and running it again gives the same result, so it is safe to run after any change to the
 * product list or the accepted partners.
 */

export interface LinkRun {
  subjects: number;
  products: number;
  partners: number;
  regulations: number;
  formats: number;
  certifications: number;
  links: number;
}

export async function linkCompanyEntities(
  company: Pick<CiCompany, "id" | "name" | "productUrls" | "category">,
  dependencies: {
    entities: Pick<D1EntityRepository, "listPartners" | "listLinkSubjects" | "replaceCompanyRuleLinks">;
    /** The company's products; defaults to those read from its site structure. */
    listProducts: () => Promise<Array<{ url: string; name: string }>>;
    /** The regulations a person tracks; defaults to none. */
    listRegulations?: () => Promise<Array<{ slug: string; name: string; kind?: RegulationKind }>>;
    now?: () => Date;
  },
): Promise<LinkRun> {
  const [products, partners, subjects, regulations] = await Promise.all([
    company.category === "industry_governance" ? Promise.resolve([]) : dependencies.listProducts(),
    dependencies.entities.listPartners(company.id, ["accepted"]),
    dependencies.entities.listLinkSubjects(company.id),
    // A regulator's own statements are about regulation by nature; linking them would only add noise.
    company.category === "industry_governance" || !dependencies.listRegulations ? Promise.resolve([]) : dependencies.listRegulations(),
  ]);
  const entities: MatchEntity[] = [
    ...products.map((product) => ({ kind: "product" as const, id: productUrlKey(product.url), name: product.name })),
    ...partners.map((partner) => ({ kind: "partner" as const, id: partner.id, name: partner.name })),
    ...regulations.map((regulation) => regulation.kind === "format"
      ? { kind: "format" as const, id: regulation.slug, name: regulation.name, aliases: FORMAT_ALIASES[regulation.slug] }
      : regulation.kind === "certification"
        ? { kind: "certification" as const, id: regulation.slug, name: regulation.name }
        : { kind: "regulation" as const, id: regulation.slug, name: regulation.name, aliases: REGULATION_ALIASES[regulation.slug] }),
  ];
  const matches: Array<{ subject: { type: (typeof subjects)[number]["type"]; id: string }; match: EntityMatch }> = [];
  for (const subject of subjects) {
    for (const match of matchEntities(subject.text, entities)) matches.push({ subject: { type: subject.type, id: subject.id }, match });
  }
  const links = await dependencies.entities.replaceCompanyRuleLinks(company.id, matches, (dependencies.now ?? (() => new Date()))().toISOString());
  return { subjects: subjects.length, products: products.length, partners: partners.length, regulations: regulations.filter((item) => !item.kind || item.kind === "regulation").length, formats: regulations.filter((item) => item.kind === "format").length, certifications: regulations.filter((item) => item.kind === "certification").length, links };
}

/** The products of a company as read from its site structure, for use as link targets. */
export function productsFromSite(db: D1Database, company: { id: string; name: string; productUrls: string[] }) {
  return async () => (await listCompanyProducts(db, company)).products.filter((product) => !isMentionOnly(product)).map((product) => ({ url: product.url, name: product.name }));
}
