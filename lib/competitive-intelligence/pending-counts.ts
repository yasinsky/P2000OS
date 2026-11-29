import { regulationCandidates } from "./regulation-candidates";
import type { D1CompetitiveIntelligenceRepository } from "./repository";
import type { ImportableEmail } from "../dataset-files-import";

/** Regulation names waiting for Track or Ignore: the pattern-found ones plus the AI-proposed ones not already listed. */
export async function pendingRegulationNameCount(repository: D1CompetitiveIntelligenceRepository): Promise<number> {
  const [signals, regulations] = await Promise.all([repository.signals.listAcceptedStatements(), repository.listRegulations()]);
  const decided = new Set(regulations.map((item) => item.slug));
  const found = regulationCandidates(signals, decided);
  const proposals = await repository.entities.listRegulationProposals(decided).catch(() => []);
  const listed = new Set(found.map((item) => item.slug));
  return found.length + proposals.filter((item) => !listed.has(item.slug)).length;
}

/** Captured emails still open: not already in the dataset and not dismissed. */
export function openCapturedEmailCount(emails: Array<Pick<ImportableEmail, "status">>): number {
  return emails.filter((email) => email.status !== "already_present" && email.status !== "dismissed").length;
}
