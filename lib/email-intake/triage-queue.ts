// Email Intake Step 5: assembles the ranked triage queue from the pieces the
// repository already exposes. Kept out of the page components so the Inbox and
// the Issues page cannot drift into two different orderings.
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { detectDuplicateLinks } from "./near-duplicate";
import type { SupabaseEmailIntakeRepository } from "./supabase-repository";
import { rankTriageQueue, type TriageRow } from "./triage-priority";
import type { EmailIntakeListItem } from "./types";

export type TriageQueue = {
  rows: TriageRow[];
  duplicateCount: number;
};

export async function buildTriageQueue(
  repository: SupabaseEmailIntakeRepository,
  emails: EmailIntakeListItem[],
): Promise<TriageQueue> {
  if (!emails.length) return { rows: [], duplicateCount: 0 };
  const emailIds = emails.map((email) => email.id);
  const [linksByEmailId, duplicateCandidates, companies] = await Promise.all([
    repository.listLinkSummariesForEmails(emailIds),
    repository.listDuplicateCandidates(emailIds),
    getCiRepository().listCompanies({ includeArchived: false })
      .catch(() => [] as Array<{ id: string; name: string; websiteUrl: string | null }>),
  ]);
  const duplicatesByEmailId = detectDuplicateLinks(duplicateCandidates);
  const rows = rankTriageQueue({
    emails,
    linksByEmailId,
    duplicatesByEmailId,
    companies: companies.map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl })),
  });
  return { rows, duplicateCount: duplicatesByEmailId.size };
}
