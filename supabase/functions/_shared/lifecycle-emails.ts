// Best-effort account lifecycle emails triggered from the parse pipeline.
// A send (or even a lookup) failure here must never affect ingestion or
// parsing state - callers should invoke these and swallow/log any error.
import type { SupabaseClient } from "@supabase/supabase-js";

async function sendPostmarkEmail(input: {
  serverToken: string;
  fromEmail: string;
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<void> {
  const response = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Postmark-Server-Token": input.serverToken,
    },
    body: JSON.stringify({
      From: input.fromEmail,
      To: input.to,
      Subject: input.subject,
      TextBody: input.textBody,
      HtmlBody: input.htmlBody,
      MessageStream: "outbound",
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Postmark send failed (${response.status}): ${detail}`);
  }
}

async function accountEmailFor(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error || !data?.user?.email) return null;
  return data.user.email;
}

export type LifecycleEmailConfig = { serverToken: string; fromEmail: string };

// Sent once, the first time any email successfully reaches ei_emails for a
// user (any parsing status) - explains that Review/verification/context are
// what make the captured intelligence usable.
export async function maybeSendFirstUploadConfirmation(
  supabase: SupabaseClient,
  userId: string,
  config: LifecycleEmailConfig,
): Promise<void> {
  if (!config.serverToken || !config.fromEmail) return;
  const { data: shouldSend, error } = await supabase.rpc("claim_ei_lifecycle_email_once", {
    target_user_id: userId,
    target_email_type: "first_upload_confirmation",
  });
  if (error || shouldSend !== true) return;
  const to = await accountEmailFor(supabase, userId);
  if (!to) return;
  await sendPostmarkEmail({
    ...config,
    to,
    subject: "Your first forwarded email is in Email Intake",
    textBody: [
      "Your first forward made it through processing.",
      "",
      "Before it's fully usable evidence, take a look at Review: confirm uncertain fields, add context, and correct anything the parser got wrong. A few minutes of review turns a forwarded email into trustworthy intelligence.",
    ].join("\n"),
    htmlBody: [
      "<p>Your first forward made it through processing.</p>",
      "<p>Before it's fully usable evidence, take a look at Review: confirm uncertain fields, add context, and correct anything the parser got wrong. A few minutes of review turns a forwarded email into trustworthy intelligence.</p>",
    ].join(""),
  });
}

// Sent once per crossing when at least half of a user's logged emails need
// review, and reset (without sending) once the ratio drops back below 50%.
export async function maybeSendHalfNeedsReviewNudge(
  supabase: SupabaseClient,
  userId: string,
  config: LifecycleEmailConfig,
): Promise<void> {
  if (!config.serverToken || !config.fromEmail) return;
  const [{ count: totalCount }, { count: needsReviewCount }] = await Promise.all([
    supabase.from("ei_emails").select("id", { count: "exact", head: true }).eq("user_id", userId),
    supabase.from("ei_emails").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("parsing_status", "needs_review"),
  ]);
  const total = totalCount ?? 0;
  if (total === 0) return;
  const aboveThreshold = (needsReviewCount ?? 0) / total >= 0.5;

  const { data: shouldSend, error } = await supabase.rpc("claim_ei_lifecycle_nudge", {
    target_user_id: userId,
    target_above_threshold: aboveThreshold,
  });
  if (error || shouldSend !== true) return;
  const to = await accountEmailFor(supabase, userId);
  if (!to) return;
  await sendPostmarkEmail({
    ...config,
    to,
    subject: "A quick review pass will make your intel more useful",
    textBody: [
      "At least half of your logged emails are waiting on review.",
      "",
      "Reviewing them - confirming a field, adding a note, correcting a value - is what turns uncertain parsing into data you can trust and act on. Open Review to work through them.",
    ].join("\n"),
    htmlBody: [
      "<p>At least half of your logged emails are waiting on review.</p>",
      "<p>Reviewing them — confirming a field, adding a note, correcting a value — is what turns uncertain parsing into data you can trust and act on. Open Review to work through them.</p>",
    ].join(""),
  });
}
