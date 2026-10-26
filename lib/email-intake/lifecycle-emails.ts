import type { SupabaseClient } from "@supabase/supabase-js";
import { deliverGuide, type GuideDeliveryResult } from "./guide-delivery";

// Sent once, automatically, right after a user's first address is verified.
// Best-effort: a send failure is logged but never surfaces to the caller,
// consistent with how preview failures never affect ingestion/parsing state.
export async function sendPostVerificationGuideEmail(
  serviceRoleClient: SupabaseClient,
  input: { userId: string; email: string },
): Promise<void> {
  try {
    await deliverGuide(serviceRoleClient, { userId: input.userId, emails: [input.email], emailType: "post_verification_guide" }, {
      subject: "Your Email Intake address is ready",
      textBody: [
        "Your forwarding address is verified.",
        "",
        "Forward or CC any email you want preserved as evidence. Add a short note above the forwarded message about why it matters and what it relates to (a campaign, persona, or product) - that note stays separate from the original email and helps your assistant recognize patterns over time.",
        "",
        "Open Dataset Files to review received emails before adding them to the dataset.",
      ].join("\n"),
      htmlBody: [
        "<p>Your forwarding address is verified.</p>",
        "<p>Forward or CC any email you want preserved as evidence. Add a short note above the forwarded message about why it matters and what it relates to (a campaign, persona, or product) — that note stays separate from the original email and helps your assistant recognize patterns over time.</p>",
        "<p>Open Dataset Files to review received emails before adding them to the dataset.</p>",
      ].join(""),
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "email_intake_lifecycle_send_failed", email_type: "post_verification_guide", error: error instanceof Error ? error.message : String(error) }));
  }
}

// One confirmed provider submission per intended recipient. Failed recipients
// remain retryable; successful or unresolved attempts are never blindly resent.
export async function sendManualGuideEmail(
  client: SupabaseClient,
  input: { userId: string; emails: string[] },
): Promise<GuideDeliveryResult> {
  if (!input.emails.length) {
    throw new Error("Verify at least one address before requesting the guide.");
  }
  return deliverGuide(client, { ...input, emailType: "manual_guide_request" }, {
    subject: "Your Email Intake quick guide",
    textBody: [
      "Here's the short version:",
      "",
      "1. Forward or CC any email you want kept as evidence to your personal capture address.",
      "2. Add a short note above the forwarded message - a line or two on why it matters. That note stays separate from the original email, never mixed into its text.",
      "3. We parse the forward automatically: sender, subject, date, and body become structured fields, and your note becomes its own record alongside them.",
      "4. Open Dataset Files and review received emails. Confirm uncertain fields, then explicitly add reviewed material to the dataset before using it as shared evidence.",
      "",
      "That's it. Every forward keeps its original source, checksum, and full processing history.",
    ].join("\n"),
    htmlBody: [
      "<p>Here's the short version:</p>",
      "<ol>",
      "<li>Forward or CC any email you want kept as evidence to your personal capture address.</li>",
      "<li>Add a short note above the forwarded message — a line or two on why it matters. That note stays separate from the original email, never mixed into its text.</li>",
      "<li>We parse the forward automatically: sender, subject, date, and body become structured fields, and your note becomes its own record alongside them.</li>",
      "<li>Open Dataset Files and review received emails. Confirm uncertain fields, then explicitly add reviewed material to the dataset before using it as shared evidence.</li>",
      "</ol>",
      "<p>That's it. Every forward keeps its original source, checksum, and full processing history.</p>",
    ].join(""),
  });
}
