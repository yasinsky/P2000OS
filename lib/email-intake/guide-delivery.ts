import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEmail } from "./address";
import { PostmarkSendError, sendPostmarkEmail } from "../postmark/send";

export type GuideDeliveryState = "requested" | "sending" | "sent" | "failed" | "unknown";
export type GuideDelivery = { recipient: string; state: GuideDeliveryState; updated_at: string };
export type GuideDeliveryResult = {
  sent: boolean; complete: boolean; recipients: string[]; deliveries: GuideDelivery[];
};

export async function deliverGuide(
  client: SupabaseClient,
  input: { userId: string; emailType: "manual_guide_request" | "post_verification_guide"; emails: string[] },
  content: Omit<Parameters<typeof sendPostmarkEmail>[0], "to">,
): Promise<GuideDeliveryResult> {
  const recipients: string[] = [];
  const deliveries: GuideDelivery[] = [];
  for (const recipient of new Set(input.emails.map(normalizeEmail))) {
    const attemptId = crypto.randomUUID();
    const { data: claimed, error } = await client.rpc("claim_ei_guide_delivery", {
      target_user_id: input.userId, target_email_type: input.emailType,
      target_recipient: recipient, target_attempt_id: attemptId,
    });
    if (error) throw new Error(`Could not reserve guide delivery: ${error.message}`);
    if (claimed !== true && claimed !== false) throw new Error("Invalid guide delivery reservation response.");
    if (!claimed) {
      const { data: existing, error: readError } = await client.from("ei_guide_deliveries")
        .select("recipient, state, updated_at").eq("user_id", input.userId)
        .eq("email_type", input.emailType).eq("recipient", recipient).single<GuideDelivery>();
      if (readError || !existing) throw new Error("Could not read the reserved guide delivery state.");
      deliveries.push(existing);
      continue;
    }
    let state: GuideDeliveryState = "sent";
    let messageId: string | null = null;
    let failure: string | null = null;
    try {
      messageId = (await sendPostmarkEmail({ ...content, to: recipient })).messageId;
    } catch (error) {
      state = error instanceof PostmarkSendError && error.outcome === "rejected" ? "failed" : "unknown";
      failure = state === "failed" ? "The provider rejected this attempt. Retry is available." : "Provider acceptance could not be confirmed. Do not resend until an administrator reconciles this attempt.";
      console.error({ event: "email_intake.guide_delivery_failed", email_type: input.emailType, attempt_id: attemptId, state });
    }
    const { data: finished, error: finishError } = await client.rpc("finish_ei_guide_delivery", {
      target_user_id: input.userId, target_email_type: input.emailType, target_recipient: recipient,
      target_attempt_id: attemptId, target_state: state, target_message_id: messageId, target_error: failure,
    });
    if (finishError || finished !== true) throw new Error("Could not persist the guide outcome. Reload delivery status; do not resend an unresolved attempt.");
    deliveries.push({ recipient, state, updated_at: new Date().toISOString() });
    if (state === "sent") recipients.push(recipient);
  }
  return { sent: recipients.length > 0, complete: deliveries.length > 0 && deliveries.every((delivery) => delivery.state === "sent"), recipients, deliveries };
}
