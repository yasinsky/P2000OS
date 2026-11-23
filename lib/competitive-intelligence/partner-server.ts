import { getServerAiRouter } from "../ai-routing/service";
import { getCiRepository } from "./repository";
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

export async function decidePartnerProposal(partnerId: string, decision: unknown) {
  if (decision !== "accepted" && decision !== "rejected") {
    throw new CiValidationError("Choose accepted or rejected.", "INVALID_PARTNER_DECISION");
  }
  const changed = await getCiRepository().entities.decidePartner(partnerId, decision, new Date().toISOString());
  if (!changed) throw new CiValidationError("This partner is not waiting for a decision.", "PARTNER_NOT_PROPOSED", 409);
  return { partnerId, state: decision };
}
