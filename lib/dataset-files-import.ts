import { convertFile } from "./dataset-files-convert";
import { contentKey, findDuplicate, type CompanyCandidate, type FileDraft } from "./dataset-files";
import { getCiRepository } from "./competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "./competitive-intelligence/service";
import { CiValidationError } from "./competitive-intelligence/types";
import { getSupabaseEmailIntakeRepository } from "./email-intake/supabase-repository";

export type ImportableEmail = {
  id: string; subject: string; receivedAt: string;
  status: "pending" | "review" | "failed" | "already_present" | "dismissed";
  evidenceId?: string;
};

async function requireRepository() {
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) {
    throw new CiValidationError("Captured emails are not connected for your account.", "CAPTURE_UNAVAILABLE", 409);
  }
  return repository;
}

/** Account-private inventory, up to the repository's 100 newest received emails. */
export async function listImportableEmails(): Promise<ImportableEmail[]> {
  const repository = await requireRepository();
  const rows = await repository.listEmails({ includeArchived: true });
  const [dismissed, imported] = await Promise.all([
    getCiRepository().listDismissedImportIds(), getCiRepository().listImportedEmails(rows.map((row) => row.id)),
  ]);
  return rows.map((row) => {
    const evidenceId = imported.get(row.id);
    return {
      id: row.id, subject: row.subject ?? "(no subject)", receivedAt: row.receivedAt,
      status: evidenceId ? "already_present" : dismissed.has(row.id) ? "dismissed"
        : row.parsingStatus === "failed" || row.parsingStatus === "quarantined" ? "failed"
        : row.parsingStatus === "needs_review" || row.parsingStatus === "duplicate" ? "review" : "pending",
      ...(evidenceId ? { evidenceId } : {}),
    };
  });
}

export type ImportResult =
  | { status: "already_present"; evidenceId: string }
  /** Not stored: a person decides. `reason` says why it needs a look. */
  | { status: "review"; reason: "confirm" | "no_company" | "duplicate"; draft: FileDraft };

/** Dismissing a captured email that never became evidence: import stops offering it. */
export async function dismissCapturedEmail(emailId: string) {
  const repository = await requireRepository();
  if (!(await repository.getEmail(emailId))) throw new CiValidationError("This captured email could not be found.", "EMAIL_NOT_FOUND", 404);
  await getCiRepository().dismissImport(emailId, new Date().toISOString());
}

export async function confirmCapturedEmail(input: Record<string, unknown>, trusted: Parameters<ReturnType<typeof getCompetitiveIntelligenceService>["capturePlainText"]>[1] = {}) {
  const repository = await requireRepository();
  const email = typeof input.emailId === "string" ? await repository.getEmail(input.emailId) : null;
  if (!email || typeof input.emailId !== "string") {
    throw new CiValidationError("This captured email could not be found.", "EMAIL_NOT_FOUND", 404);
  }
  if (email.parsingStatus === "quarantined") throw new CiValidationError("Quarantined emails cannot be imported.", "EMAIL_QUARANTINED", 409);
  if (input.shareWithDataset !== true) {
    throw new CiValidationError("Confirm copying this email into the app dataset.", "DATASET_SHARING_REQUIRED", 400);
  }
  const existing = (await getCiRepository().listImportedEmails([input.emailId])).get(input.emailId);
  if (existing) return { evidenceId: existing, status: "already_present" as const };
  return { ...await getCompetitiveIntelligenceService().capturePlainText(input, trusted), status: "added" as const };
}

/**
 * Re-reads one preserved raw email with the deterministic converter (no AI) and
 * prepares it for explicit review. No evidence is written until confirmation.
 */
export async function importCapturedEmail(emailId: string): Promise<ImportResult> {
  const repository = await requireRepository();
  const email = await repository.getEmail(emailId);
  if (!email) throw new CiValidationError("This captured email could not be found.", "EMAIL_NOT_FOUND", 404);
  const existingId = (await getCiRepository().listImportedEmails([emailId])).get(emailId);
  if (existingId) return { status: "already_present", evidenceId: existingId };
  if (email.parsingStatus === "quarantined") throw new CiValidationError("Quarantined emails cannot be prepared for import.", "EMAIL_QUARANTINED", 409);
  const source = await repository.getRawSource(emailId);
  if (!source) throw new CiValidationError("The preserved raw email could not be found.", "EMAIL_SOURCE_NOT_FOUND", 404);

  const companies: CompanyCandidate[] = (await getCiRepository().listCompanies())
    .filter((company) => company.status === "active")
    .map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl }));
  const subject = email.subject?.trim() || "captured-email";
  const draft = await convertFile(
    { name: `${subject.slice(0, 80).replace(/[\\/:*?"<>|]+/g, " ").trim() || "captured-email"}.eml`, size: source.bytes.byteLength, arrayBuffer: async () => source.bytes },
    companies,
  );

  // A company the person already confirmed beats the deterministic guess.
  // (an archived or removed company falls back to the guess).
  const confirmed = email.matchedCompany?.status === "confirmed" ? email.matchedCompany.companyId : null;
  const companyId = confirmed && companies.some((company) => company.id === confirmed) ? confirmed : draft.companyId;
  const review: FileDraft = { ...draft, companyId, emailId };
  const duplicate = findDuplicate(
    { title: draft.title, companyId, sender: draft.sender, date: draft.date, key: contentKey(draft.markdown) },
    await getCiRepository().listDuplicateKeys(),
  );
  if (duplicate) return { status: "review", reason: "duplicate", draft: { ...review, duplicate } };
  if (!companyId) return { status: "review", reason: "no_company", draft: review };

  return { status: "review", reason: "confirm", draft: review };
}
