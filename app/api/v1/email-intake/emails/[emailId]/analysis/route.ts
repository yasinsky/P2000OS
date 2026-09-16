import { NextResponse } from "next/server";
import { regenerateEmailAnalysis } from "@/lib/email-intake/analysis";
import {
  EmailReviewError,
  getAuthenticatedEmailReviewRepository,
} from "@/lib/email-intake/review-service";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { shouldCaptureEmailIntelligence } from "@/lib/email-intake/ci-projection";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  try {
    const { emailId } = await params;
    const repository = await getAuthenticatedEmailReviewRepository();
    const email = await repository.getEmail(emailId);
    if (!email) throw new EmailReviewError("Email not found.", 404);
    const result = await regenerateEmailAnalysis(emailId, { repository });
    if (result.status === "completed" && shouldCaptureEmailIntelligence(email.matchedCompany)) {
      try {
        const currentEmail = await repository.getEmail(emailId);
        if (currentEmail?.matchedCompany && shouldCaptureEmailIntelligence(currentEmail.matchedCompany)) {
          const { evidenceId } = await getCompetitiveIntelligenceService().captureEmailIntelligence({
            companyId: currentEmail.matchedCompany.companyId,
            emailId,
            analysisId: result.analysisId,
            subject: email.subject || "Forwarded email",
            originalSenderName: email.originalSenderName,
            originalSenderEmail: email.originalSenderEmail,
            publishedAt: email.sentAt,
            analysis: result.output,
          });
          await repository.updateConfirmedCompanyEvidence(emailId, currentEmail.matchedCompany.companyId, evidenceId);
        }
      } catch (ciError) {
        // Best-effort: the analysis itself succeeded and must still be
        // returned; projecting it into CI evidence is a non-blocking side
        // effect and a failure here must not fail this response.
        console.error("Email intelligence CI capture failed after analysis regeneration.", ciError);
      }
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof EmailReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Error && error.message === "Email not found.") {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return NextResponse.json({ error: "The competitive intelligence analysis could not be updated." }, { status: 500 });
  }
}
