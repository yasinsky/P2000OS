// Postmark outbound client for verification and guide emails.
// Requires POSTMARK_SERVER_TOKEN (Server API Token, distinct from the
// inbound webhook secret) and a From address on a confirmed Sending Domain.
export class PostmarkSendError extends Error {
  constructor(message: string, public readonly outcome: "rejected" | "unknown" = "unknown") { super(message); }
}

export async function sendPostmarkEmail(input: {
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
}): Promise<{ messageId: string }> {
  const serverToken = process.env.POSTMARK_SERVER_TOKEN;
  const fromEmail = process.env.POSTMARK_VERIFICATION_FROM_EMAIL;

  if (!serverToken || !fromEmail) {
    throw new PostmarkSendError("Postmark outbound sending is not configured.", "rejected");
  }

  const response = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Postmark-Server-Token": serverToken,
    },
    body: JSON.stringify({
      From: fromEmail,
      To: input.to,
      Subject: input.subject,
      HtmlBody: input.htmlBody,
      TextBody: input.textBody,
      MessageStream: "outbound",
    }),
  });

  if (!response.ok) {
    // A 5xx may follow provider acceptance. Do not treat it as safe to resend.
    throw new PostmarkSendError(`Postmark send failed (${response.status}).`, response.status >= 400 && response.status < 500 ? "rejected" : "unknown");
  }
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("ErrorCode" in result) || typeof result.ErrorCode !== "number") throw new PostmarkSendError("Postmark returned an invalid delivery acknowledgement.");
  if (result.ErrorCode !== 0) throw new PostmarkSendError("Postmark rejected this email.", "rejected");
  if (!("MessageID" in result) || typeof result.MessageID !== "string" || !result.MessageID) throw new PostmarkSendError("Postmark did not return a message identifier.");
  return { messageId: result.MessageID };
}
