import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { normalizeEmailAddress } from "@/lib/email-intake/parser";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as {
    patternType?: string;
    instruction?: string;
  };
  const instruction = body.instruction?.trim();
  if (!instruction || instruction.length > 2000) {
    return NextResponse.json({ error: "instruction is required (max 2000 characters)." }, { status: 400 });
  }
  if (body.patternType !== "not_company" && body.patternType !== "company_override" && body.patternType !== "instruction") {
    return NextResponse.json({ error: "patternType must be not_company, company_override, or instruction." }, { status: 400 });
  }
  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });
  if (!email.originalSenderEmail) {
    return NextResponse.json({ error: "This email has no identified sender to attach a pattern to." }, { status: 409 });
  }
  const pattern = await repository.createSenderPattern({
    senderEmailNormalized: normalizeEmailAddress(email.originalSenderEmail),
    patternType: body.patternType,
    instruction,
    sourceEmailId: emailId,
  });
  // A "not_company" pattern always overrides an existing suggestion for this sender.
  if (body.patternType === "not_company" && email.matchedCompany?.status !== "confirmed") {
    await repository.decideCompanyMatch(emailId, "dismissed");
  }
  if (body.patternType === "not_company") {
    await repository.recordFeedbackEvent({
      eventType: "not_company",
      emailId,
      senderEmailNormalized: email.originalSenderEmail,
      targetRef: "matched_company",
      beforeValue: email.matchedCompany?.companyName ?? null,
      afterValue: { instruction },
    });
  }
  return NextResponse.json({ pattern });
}
