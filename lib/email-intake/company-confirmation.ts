// Email Intake Step 5: confirming a company match now happens from two places
// -- the email detail page and the bulk triage bar -- and both must produce
// exactly the same evidence capture, feedback event and stale-match handling.
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import type { CiCompany } from "@/lib/competitive-intelligence/types";
import { selectCompletedAnalysis } from "./ci-projection";
import { resolveStoredCompanyMatch } from "./company-match";
import type { SupabaseEmailIntakeRepository } from "./supabase-repository";
import type { EmailIntakeDetail } from "./types";

export type CompanyConfirmationResult =
  | { status: "confirmed"; evidenceId: string; enriched: boolean }
  | { status: "error"; code: "COMPANY_MATCH_STALE" | "NO_MATCH"; message: string };

export async function confirmCompanyMatch(
  repository: SupabaseEmailIntakeRepository,
  email: EmailIntakeDetail,
  companies?: Pick<CiCompany, "id" | "name" | "websiteUrl">[],
): Promise<CompanyConfirmationResult> {
  if (!email.matchedCompany) {
    return { status: "error", code: "NO_MATCH", message: "No company match to confirm." };
  }
  const catalogue = companies ?? await getCiRepository().listCompanies({ includeArchived: false });
  const companyTarget = resolveStoredCompanyMatch(
    email.matchedCompany,
    catalogue,
    email.originalSenderEmail,
  );
  if (!companyTarget) {
    return {
      status: "error",
      code: "COMPANY_MATCH_STALE",
      message: `The saved ${email.matchedCompany.companyName} match no longer maps to one active Market Signals company. Re-run company recognition before confirming it.`,
    };
  }
  if (companyTarget.companyId !== email.matchedCompany.companyId
    || companyTarget.companyName !== email.matchedCompany.companyName) {
    await repository.setCompanyMatch(email.id, companyTarget);
  }

  const completedAnalysis = selectCompletedAnalysis(
    await repository.listAnalyses(email.id, { completedOnly: true }),
  );
  const ciService = getCompetitiveIntelligenceService();
  const { evidenceId } = completedAnalysis?.output
    ? await ciService.captureEmailIntelligence({
        companyId: companyTarget.companyId,
        emailId: email.id,
        analysisId: completedAnalysis.id,
        subject: email.subject || "Forwarded email",
        originalSenderName: email.originalSenderName,
        originalSenderEmail: email.originalSenderEmail,
        publishedAt: email.sentAt,
        analysis: completedAnalysis.output,
      })
    : await ciService.capturePlainText({
        companyId: companyTarget.companyId,
        title: email.subject || "Forwarded email",
        content: email.bodyText || "",
        author: email.originalSenderName || email.originalSenderEmail || undefined,
        emailId: email.id,
      });
  await repository.decideCompanyMatch(email.id, "confirmed", evidenceId);
  await repository.recordFeedbackEvent({
    eventType: "match_confirmed",
    emailId: email.id,
    senderEmailNormalized: email.originalSenderEmail,
    targetRef: "matched_company",
    beforeValue: null,
    afterValue: { companyId: companyTarget.companyId, companyName: companyTarget.companyName },
  });
  return { status: "confirmed", evidenceId, enriched: Boolean(completedAnalysis?.output) };
}
