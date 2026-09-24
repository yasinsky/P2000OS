import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { linkSignature, suggestLinkRules } from "@/lib/email-intake/sender-profile";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string; linkId: string }> },
) {
  const { emailId, linkId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { dismissed?: unknown };
  if (typeof body.dismissed !== "boolean") {
    return NextResponse.json({ error: "dismissed must be a boolean." }, { status: 400 });
  }

  const link = await repository.getLinkEvidence(emailId, linkId);
  if (!link) return NextResponse.json({ error: "Link not found." }, { status: 404 });

  await repository.setLinkDismissed(emailId, linkId, body.dismissed);

  const email = await repository.getEmail(emailId);
  const sender = email?.originalSenderEmail ?? null;
  const signature = linkSignature(link);
  await repository.recordFeedbackEvent({
    eventType: body.dismissed ? "link_dismissed" : "link_restored",
    emailId,
    senderEmailNormalized: sender,
    targetRef: signature,
    beforeValue: { dismissed: !body.dismissed },
    afterValue: { dismissed: body.dismissed, linkId, rawUrl: link.rawUrl, label: link.label, category: link.category },
  });

  // Offer the rule at the moment the user is already thinking about this exact
  // link, rather than waiting for the next page load.
  const suggestion = sender && body.dismissed
    ? suggestLinkRules({
        senderEmailNormalized: sender,
        events: await repository.listFeedbackEventsForSender(sender),
        existingRules: await repository.listSenderLinkRules(sender),
      }).find((candidate) => candidate.linkSignature === signature) ?? null
    : null;

  return NextResponse.json({ dismissed: body.dismissed, suggestion });
}
