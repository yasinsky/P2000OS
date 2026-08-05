import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPostmarkEmail } from "../postmark/send";

type LifecycleEmailType = "post_verification_guide" | "manual_guide_request" | "first_upload_confirmation";

// Claims a strictly one-time lifecycle email through the service-role RPC.
// Returns false if this type was already sent for this user - the caller
// must not send again.
async function claimOnce(client: SupabaseClient, userId: string, emailType: LifecycleEmailType): Promise<boolean> {
  const { data, error } = await client.rpc("claim_ei_lifecycle_email_once", {
    target_user_id: userId,
    target_email_type: emailType,
  });
  if (error) throw new Error(`Could not record lifecycle email state: ${error.message}`);
  return data === true;
}

// Sent once, automatically, right after a user's first address is verified.
// Best-effort: a send failure is logged but never surfaces to the caller,
// consistent with how preview failures never affect ingestion/parsing state.
export async function sendPostVerificationGuideEmail(
  serviceRoleClient: SupabaseClient,
  input: { userId: string; email: string },
): Promise<void> {
  const shouldSend = await claimOnce(serviceRoleClient, input.userId, "post_verification_guide");
  if (!shouldSend) return;
  try {
    await sendPostmarkEmail({
      to: input.email,
      subject: "Your Email Intake address is ready",
      textBody: [
        "Your forwarding address is verified.",
        "",
        "Forward or CC any email you want preserved as evidence. Add a short note above the forwarded message about why it matters and what it relates to (a campaign, persona, or product) - that note stays separate from the original email and helps your assistant recognize patterns over time.",
        "",
        "Open Email Intake to see it arrive.",
      ].join("\n"),
      htmlBody: [
        "<p>Your forwarding address is verified.</p>",
        "<p>Forward or CC any email you want preserved as evidence. Add a short note above the forwarded message about why it matters and what it relates to (a campaign, persona, or product) — that note stays separate from the original email and helps your assistant recognize patterns over time.</p>",
        "<p>Open Email Intake to see it arrive.</p>",
      ].join(""),
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "email_intake_lifecycle_send_failed", email_type: "post_verification_guide", error: error instanceof Error ? error.message : String(error) }));
  }
}

// User-triggered from the Settings "Email me a short guide" action. One-time
// per user; returns whether it actually sent so the UI can show accurate copy.
export async function sendManualGuideEmail(
  client: SupabaseClient,
  input: { userId: string; email: string },
): Promise<{ sent: boolean }> {
  const shouldSend = await claimOnce(client, input.userId, "manual_guide_request");
  if (!shouldSend) return { sent: false };
  await sendPostmarkEmail({
    to: input.email,
    subject: "Your Email Intake quick guide",
    textBody: [
      "Here's the short version:",
      "",
      "1. Forward or CC any email you want preserved to your personal capture address.",
      "2. Add a short note above the forwarded message: why it matters, and what it relates to.",
      "3. Check Review periodically - uncertain fields need a quick confirmation before they're trusted data.",
      "",
      "That's it. Every forward keeps its original source, checksum, and processing history.",
    ].join("\n"),
    htmlBody: [
      "<p>Here's the short version:</p>",
      "<ol>",
      "<li>Forward or CC any email you want preserved to your personal capture address.</li>",
      "<li>Add a short note above the forwarded message: why it matters, and what it relates to.</li>",
      "<li>Check Review periodically — uncertain fields need a quick confirmation before they're trusted data.</li>",
      "</ol>",
      "<p>That's it. Every forward keeps its original source, checksum, and processing history.</p>",
    ].join(""),
  });
  return { sent: true };
}
