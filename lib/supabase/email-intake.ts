import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPostmarkEmail } from "../postmark/send";
import { sendPostVerificationGuideEmail } from "../email-intake/lifecycle-emails";

const VERIFICATION_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Lowercase the domain only; local-part case and provider-specific quirks
// (e.g. Gmail dots) are preserved deliberately, mirroring the inbound function.
export function normalizeEmail(raw: string): string {
  const trimmed = raw.trim();
  const at = trimmed.lastIndexOf("@");
  if (at === -1) return trimmed.toLowerCase();
  return `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`;
}

function readHttpBaseUrl(value: string | undefined): URL | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

// Cloud deployments can expose Wrangler bindings without populating process.env.
// Prefer an explicit public deployment URL, but replace a local/missing value with
// the authenticated request origin so verification mail never points to localhost.
export function resolveEmailIntakeAppBaseUrl(
  configuredBaseUrl: string | undefined,
  requestUrl: string | undefined,
): string {
  const configured = readHttpBaseUrl(configuredBaseUrl);
  const request = readHttpBaseUrl(requestUrl);
  const selected = configured && !isLoopbackHost(configured.hostname)
    ? configured
    : request && !isLoopbackHost(request.hostname)
      ? request
      : configured ?? request ?? new URL("http://localhost:3000");
  return selected.origin;
}

export async function createAndSendAddressVerification(
  supabase: SupabaseClient,
  input: { userId: string; addressId: string; email: string; requestUrl?: string },
): Promise<void> {
  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();

  const { error } = await supabase.from("ei_email_verifications").insert({
    verified_address_id: input.addressId,
    user_id: input.userId,
    token_hash: tokenHash,
    expires_at: expiresAt,
  });
  if (error) throw new Error(`Could not create verification token: ${error.message}`);

  const baseUrl = resolveEmailIntakeAppBaseUrl(process.env.APP_BASE_URL, input.requestUrl);
  const verifyUrl = `${baseUrl}/email-intake/verify-address?token=${token}`;

  await sendPostmarkEmail({
    to: input.email,
    subject: "Confirm your Email Intake forwarding address",
    textBody: `Confirm this address can forward email into Email Intake by opening this link:\n\n${verifyUrl}\n\nThis link expires in 24 hours. If you did not request this, ignore this email.`,
    htmlBody: `<p>Confirm this address can forward email into Email Intake by opening this link:</p><p><a href="${verifyUrl}">${verifyUrl}</a></p><p>This link expires in 24 hours. If you did not request this, ignore this email.</p>`,
  });
}

export type ConsumeVerificationResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "expired" | "already_used" };

// Runs with a service-role client: the link is clicked from an email client,
// which may not carry the original browser's session cookie.
export async function consumeAddressVerificationToken(
  serviceRoleClient: SupabaseClient,
  token: string,
): Promise<ConsumeVerificationResult> {
  const tokenHash = await sha256Hex(token);

  const { data: verification } = await serviceRoleClient
    .from("ei_email_verifications")
    .select("id, user_id, verified_address_id, expires_at, consumed_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (!verification) return { ok: false, reason: "invalid" };
  if (verification.consumed_at) return { ok: false, reason: "already_used" };
  if (new Date(verification.expires_at).getTime() < Date.now()) return { ok: false, reason: "expired" };

  const { error: consumeError } = await serviceRoleClient
    .from("ei_email_verifications")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", verification.id);
  if (consumeError) return { ok: false, reason: "invalid" };

  const { error: addressError } = await serviceRoleClient
    .from("ei_verified_email_addresses")
    .update({ is_verified: true, verified_at: new Date().toISOString() })
    .eq("id", verification.verified_address_id);
  if (addressError) return { ok: false, reason: "invalid" };

  // Best-effort and idempotent across every address a user verifies - the
  // claim RPC ensures only the first verification of any kind sends it.
  const { data: accountUser } = await serviceRoleClient.auth.admin.getUserById(verification.user_id);
  if (accountUser?.user?.email) {
    await sendPostVerificationGuideEmail(serviceRoleClient, {
      userId: verification.user_id,
      email: accountUser.user.email,
    });
  }

  return { ok: true };
}
