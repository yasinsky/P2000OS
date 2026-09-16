import { NextResponse } from "next/server";
import { regenerateEmailAnalysis } from "@/lib/email-intake/analysis";
import { captureEmailEvidenceForCompany } from "@/lib/email-intake/ci-bridge";
import {
  EmailReviewError,
  getAuthenticatedEmailReviewRepository,
} from "@/lib/email-intake/review-service";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  try {
    const { emailId } = await params;
    const repository = await getAuthenticatedEmailReviewRepository();
    const email = await repository.getEmail(emailId);
    if (!email) throw new EmailReviewError("Email not found.", 404);
    const result = await regenerateEmailAnalysis(emailId, { repository });
    if (result.status === "completed" && email.matchedCompany?.status === "confirmed") {
      await captureEmailEvidenceForCompany({
        email,
        companyId: email.matchedCompany.companyId,
        analyses: await repository.listAnalyses(emailId),
      });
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
