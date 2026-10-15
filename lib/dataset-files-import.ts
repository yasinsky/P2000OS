import { convertFile } from "./dataset-files-convert";
import type { CompanyCandidate } from "./dataset-files";
import { getCiRepository } from "./competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "./competitive-intelligence/service";
import { CiValidationError } from "./competitive-intelligence/types";
import { getSupabaseEmailIntakeRepository } from "./email-intake/supabase-repository";

export type ImportableEmail = { id: string; subject: string; receivedAt: string };

async function requireRepository() {
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) {
    throw new CiValidationError("Captured emails are not connected for your account.", "CAPTURE_UNAVAILABLE", 409);
  }
  return repository;
}

/** Every captured email that still exists (archived included), newest first. */
export async function listImportableEmails(): Promise<ImportableEmail[]> {
  const repository = await requireRepository();
  const rows = await repository.listEmails({ includeArchived: true });
  return rows.map((row) => ({ id: row.id, subject: row.subject ?? "(no subject)", receivedAt: row.receivedAt }));
}

export type ImportResult =
  | { status: "imported"; evidenceId: string }
  | { status: "needs_company"; subject: string };

/**
 * Re-reads one preserved raw email with the deterministic converter (no AI) and
 * stores it as a Dataset file. Evidence ids derive from (company, email id), so
 * running it twice never duplicates a file.
 */
export async function importCapturedEmail(emailId: string): Promise<ImportResult> {
  const repository = await requireRepository();
  const [source, email] = await Promise.all([repository.getRawSource(emailId), repository.getEmail(emailId)]);
  if (!source || !email) throw new CiValidationError("This captured email could not be found.", "EMAIL_NOT_FOUND", 404);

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
  if (!companyId) {
    return { status: "needs_company", subject: draft.title };
  }

  const { evidenceId } = await getCompetitiveIntelligenceService().capturePlainText({
    companyId,
    emailId,
    title: draft.title,
    content: draft.markdown,
    publishedAt: draft.date,
    labels: draft.labels,
    file: { name: draft.name, type: draft.type, pages: draft.pages, sender: draft.sender, sourceHtml: draft.sourceHtml },
  });
  return { status: "imported", evidenceId };
}
