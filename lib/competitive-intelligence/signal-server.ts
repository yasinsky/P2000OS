import { getServerAiRouter } from "../ai-routing/service";
import { queueGoneSignals, readNamedThings } from "./named-things";
import { getCiRepository } from "./repository";
import { clearSignalQueue, foldSignalQueue, reviewSignalCandidates, runSignalExtraction } from "./signal-extraction";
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

/** Applies the decision lists of several review sets in turn; a set that fails stops the rest, and the ones already applied stay applied. */
export async function reviewSignalSets(companyId: string, sets: unknown) {
  if (!Array.isArray(sets) || !sets.length || sets.length > 40) {
    throw new CiValidationError("Send between one and forty review sets.", "SIGNAL_SETS_INVALID");
  }
  const totals = { accepted: 0, merged: 0, enriched: 0, rejected: 0, occurrencesAdded: 0, setsApplied: 0 };
  for (const entry of sets) {
    const setId = entry && typeof entry === "object" && typeof (entry as { setId?: unknown }).setId === "string" ? (entry as { setId: string }).setId : "";
    if (!setId) throw new CiValidationError("Each review set needs its id.", "SIGNAL_SETS_INVALID");
    const result = await reviewSignalSet(companyId, setId, (entry as { decisions?: unknown }).decisions ?? []);
    totals.accepted += result.accepted;
    totals.merged += result.merged;
    totals.enriched += result.enriched;
    totals.rejected += result.rejected;
    totals.occurrencesAdded += result.occurrencesAdded;
    totals.setsApplied += 1;
  }
  return totals;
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

/** Evidence pages read per model call in a clean run; the same size the standalone run uses. */
export const CLEAN_RUN_BATCH = 8;

/** What a clean run would do, per active company: pending candidates to clear and evidence pages to read. */
export async function cleanRunPlan() {
  const repository = getCiRepository();
  const companies = (await repository.listCompanies()).filter((company) => company.status === "active");
  return Promise.all(companies.map(async (company) => {
    const pending = await repository.signals.listPendingSignalsForMatching(company.id);
    const { total } = await repository.signals.listSignalEvidencePage(company.id, 0, 1);
    return { companyId: company.id, name: company.name, pendingCandidates: pending.length, evidencePages: total, batches: Math.ceil(total / CLEAN_RUN_BATCH) };
  }));
}

/** Closes a company's waiting candidates without any learning. Evidence and accepted signals stay. */
export async function clearCompanySignalQueue(companyId: string) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  const cleared = await clearSignalQueue(repository.signals, companyId, () => new Date());
  // A clean run reads every page whole again, so what was read before is forgotten.
  await repository.signals.clearSignalCoverage(companyId);
  return cleared;
}

/** Reads one batch of the company's evidence with the material-change check; call again with `nextOffset` until it is null. */
export async function cleanRunBatch(companyId: string, offset: number) {
  const repository = getCiRepository();
  const page = await repository.signals.listSignalEvidencePage(companyId, offset, CLEAN_RUN_BATCH);
  const next = offset + page.rows;
  let nextOffset = page.rows > 0 && next < page.total ? next : null;
  // Pages without a URL (search-grounded reports) cannot be read by signal extraction; skip them and carry on.
  if (!page.documents.length) return { total: page.total, read: 0, nextOffset, result: null };
  const result = await runSignalExtraction(companyId, {
    store: repository.signals,
    getCompany: (id) => repository.getCompany(id),
    resolveRouter: getServerAiRouter,
    evidence: page.documents,
    initiator: "clean_run",
  });
  // A long page takes several calls: stay on this batch until every window of it is read.
  if (result.status !== "unresolved" && (result.windowsLeft ?? 0) > 0) nextOffset = offset;
  return { total: page.total, read: page.documents.length, nextOffset, windowsLeft: result.windowsLeft ?? 0, result };
}

/** Folds a company's waiting rewordings into the signals they restate, without any AI call. */
export async function foldCompanySignalQueue(companyId: string) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  return foldSignalQueue(repository.signals, companyId, () => new Date());
}

async function activeCompany(companyId: string) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  return { repository, company };
}

/** Reads one batch of stored evidence for the names the company gives its products and projects; call again while `remaining` is above zero. */
export async function readCompanyNames(companyId: string) {
  const { repository, company } = await activeCompany(companyId);
  return readNamedThings(repository.namedThings, { company, resolveRouter: getServerAiRouter });
}

/** Queues a signal for every known name that no current page of the company's website contains. No AI call. */
export async function checkCompanyNames(companyId: string) {
  const { repository, company } = await activeCompany(companyId);
  return queueGoneSignals(repository.namedThings, repository.signals, { company });
}
