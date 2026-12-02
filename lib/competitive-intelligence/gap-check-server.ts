import type { CiCompanyCoverage } from "./coverage";
import { GAP_WINDOW_MONTHS, runGapCheck, type GapCheck } from "./gap-check";
import { getCiRepository } from "./repository";

/**
 * The gap check as the Coverage view needs it: your own company against each tracked competitor, from the stored
 * evidence of the last 18 months and the per-company source-class coverage already loaded. Deterministic and free;
 * only an approved search from a gap costs anything.
 */
export async function loadGapCheck(coverage: CiCompanyCoverage[], now = new Date()): Promise<GapCheck> {
  const repository = getCiRepository();
  const since = new Date(now);
  since.setUTCMonth(since.getUTCMonth() - GAP_WINDOW_MONTHS);
  const [companies, rows] = await Promise.all([repository.listCompanies(), repository.listGapEvidence(since.toISOString())]);
  const tracked = companies.filter((company) => company.status === "active" && company.category === "competitor");
  return runGapCheck({ companies: tracked, coverage, rows, now });
}
