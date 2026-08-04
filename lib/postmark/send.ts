// Minimal Postmark outbound Send API client, used only for sender-verification
// emails. Requires POSTMARK_SERVER_TOKEN (Server API Token, distinct from the
// inbound webhook secret) and a From address on a confirmed Sending Domain.
export class PostmarkSendError extends Error {}

export async function sendPostmarkEmail(input: {
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
}): Promise<void> {
  const serverToken = process.env.POSTMARK_SERVER_TOKEN;
  const fromEmail = process.env.POSTMARK_VERIFICATION_FROM_EMAIL;

  if (!serverToken || !fromEmail) {
    throw new PostmarkSendError("Postmark outbound sending is not configured.");
  }

  const response = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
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
    const detail = await response.text();
    throw new PostmarkSendError(`Postmark send failed (${response.status}): ${detail}`);
  }
}
