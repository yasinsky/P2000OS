import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { confirmCompanyMatch } from "@/lib/email-intake/company-confirmation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { decision?: string };
  if (body.decision !== "confirm" && body.decision !== "dismiss") {
    return NextResponse.json({ error: "decision must be confirm or dismiss." }, { status: 400 });
  }
  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });
  if (!email.matchedCompany) return NextResponse.json({ error: "No company match to decide on." }, { status: 409 });

  if (body.decision === "dismiss") {
    await repository.decideCompanyMatch(emailId, "dismissed");
    await repository.recordFeedbackEvent({
      eventType: "match_rejected",
      emailId,
      senderEmailNormalized: email.originalSenderEmail,
      targetRef: "matched_company",
      beforeValue: { companyId: email.matchedCompany.companyId, companyName: email.matchedCompany.companyName },
      afterValue: null,
    });
    return NextResponse.json({ status: "dismissed" });
  }

  try {
    const result = await confirmCompanyMatch(repository, email);
    if (result.status === "error") {
      return NextResponse.json({ error: result.message, code: result.code }, { status: 409 });
    }
    return NextResponse.json({ status: "confirmed", evidenceId: result.evidenceId, enriched: result.enriched });
  } catch (error) {
    console.error("Email Intake company confirmation failed", {
      emailId,
      code: error instanceof CiValidationError ? error.code : "UNKNOWN",
    });
    if (error instanceof CiValidationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "The company match could not be added as evidence." }, { status: 500 });
  }
}
