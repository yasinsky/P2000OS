import { getServerAiRouter } from "../ai-routing/service";
import { getCiRepository } from "./repository";
import { reviewSignalCandidates, runSignalExtraction } from "./signal-extraction";
import { CiValidationError } from "./types";

// Server wiring for signal review and the standalone extraction run. The libraries take a
// store so tests can run them against Miniflare with a fake router.

export function getSignalRepository() {
  return getCiRepository().signals;
}

export async function reviewSignalSet(companyId: string, setId: string, decisions: unknown) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") {
    throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  }
  return reviewSignalCandidates(repository.signals, {
    companyId,
    setId,
    decisions,
    now: () => new Date(),
    id: () => crypto.randomUUID(),
  });
}

export async function extractSignalsForCompany(companyId: string, options: { onlyUnprocessed?: boolean } = {}) {
  const repository = getCiRepository();
  return runSignalExtraction(companyId, {
    store: repository.signals,
    getCompany: (id) => repository.getCompany(id),
    resolveRouter: getServerAiRouter,
    onlyUnprocessed: options.onlyUnprocessed,
  });
}
