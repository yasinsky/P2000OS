import { getServerAiRouter } from "../ai-routing/service";
import { getCiRepository } from "./repository";
import { linkCompanyEntities, productsFromSite } from "./entity-linking";
import { runPartnerProposal } from "./partner-proposal";
import { CiValidationError } from "./types";

// Server wiring for partner proposals and the review decision. The library takes a store so
// tests can run it against Miniflare with a fake router.

export async function proposePartnersForCompany(companyId: string) {
  const repository = getCiRepository();
  return runPartnerProposal(companyId, {
    store: repository.entities,
    getCompany: (id) => repository.getCompany(id),
    resolveRouter: getServerAiRouter,
  });
}

/** Rewrites the links from a company's statements to its products and accepted partners. */
export async function refreshLinksForCompany(companyId: string) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  return linkCompanyEntities(company, { entities: repository.entities, listProducts: productsFromSite(repository.db, company) });
}

export async function decidePartnerProposal(partnerId: string, decision: unknown) {
  if (decision !== "accepted" && decision !== "rejected") {
    throw new CiValidationError("Choose accepted or rejected.", "INVALID_PARTNER_DECISION");
  }
  const repository = getCiRepository();
  const changed = await repository.entities.decidePartner(partnerId, decision, new Date().toISOString());
  if (!changed) throw new CiValidationError("This partner is not waiting for a decision.", "PARTNER_NOT_PROPOSED", 409);
  // An accepted partner starts linking to the statements that name it. The decision stands even if linking fails.
  let links: number | null = null;
  if (decision === "accepted") {
    const companyId = await repository.entities.getPartnerCompany(partnerId);
    if (companyId) links = await refreshLinksForCompany(companyId).then((run) => run.links).catch(() => null);
  }
  return { partnerId, state: decision, links };
}
