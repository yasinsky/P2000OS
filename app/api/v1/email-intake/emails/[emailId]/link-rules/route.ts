import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { linkSignature, suggestLinkRules } from "@/lib/email-intake/sender-profile";

export const dynamic = "force-dynamic";

// Creates a remembered link rule from a suggestion the user just confirmed.
// The signature must belong to a link on this email, so a rule can only ever
// be taught from evidence the user is actually looking at.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { linkSignature?: unknown };
  if (typeof body.linkSignature !== "string" || !body.linkSignature.trim()) {
    return NextResponse.json({ error: "linkSignature is required." }, { status: 400 });
  }

  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });
  if (!email.originalSenderEmail) {
    return NextResponse.json({ error: "This email has no identified sender to attach a rule to." }, { status: 409 });
  }

  const links = await repository.listEmailLinkEvidence(emailId);
  if (!links.some((link) => linkSignature(link) === body.linkSignature)) {
    return NextResponse.json({ error: "That link is not part of this email." }, { status: 409 });
  }

  const suggestion = suggestLinkRules({
    senderEmailNormalized: email.originalSenderEmail,
    events: await repository.listFeedbackEventsForSender(email.originalSenderEmail),
    existingRules: await repository.listSenderLinkRules(email.originalSenderEmail),
  }).find((candidate) => candidate.linkSignature === body.linkSignature);
  if (!suggestion) {
    return NextResponse.json({
      error: "This link has not been dismissed often enough yet to become a rule.",
      code: "RULE_NOT_SUGGESTED",
    }, { status: 409 });
  }

  const rule = await repository.createSenderLinkRule({
    senderEmailNormalized: email.originalSenderEmail,
    linkSignature: suggestion.linkSignature,
    action: "dismiss",
    description: suggestion.description,
    observationCount: suggestion.observationCount,
    sourceEmailId: emailId,
  });
  return NextResponse.json({ rule });
}
