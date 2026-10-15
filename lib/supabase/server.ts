import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAppUser } from "@/lib/auth/app-user";
import { createCloudflareAccessSupabaseContext, emailIntakeAccessBridgeEnabled } from "@/lib/auth/supabase-identity-bridge";
import { logFailure } from "@/lib/monitoring";

export type SupabaseSession = {
  /** RLS-scoped client; its bearer token is minted per request from the Access identity. */
  supabase: SupabaseClient;
  /** Null when the Access identity is missing, not enrolled, or the bridge is off. */
  user: { id: string; email: string } | null;
  /** Why there is no user, for a plain-language message. */
  reason?: "bridge_disabled" | "not_enrolled" | "unavailable";
};

/**
 * Single sign-in: Cloudflare Access already authenticated the person, so the
 * Supabase identity is derived from that assertion on every request. There is no
 * separate Supabase sign-in and no session cookie.
 */
export async function getSupabaseSession(): Promise<SupabaseSession | { supabase: null; user: null; reason: NonNullable<SupabaseSession["reason"]> }> {
  if (!emailIntakeAccessBridgeEnabled()) return { supabase: null, user: null, reason: "bridge_disabled" };
  try {
    const context = await createCloudflareAccessSupabaseContext(await requireAppUser());
    return { supabase: context.supabase, user: { id: context.supabaseUserId, email: context.principal.verifiedEmail } };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "IDENTITY_NOT_ENROLLED") return { supabase: null, user: null, reason: "not_enrolled" };
    logFailure("auth", "supabase_session.bridge", error);
    return { supabase: null, user: null, reason: "unavailable" };
  }
}

export const SESSION_UNAVAILABLE_MESSAGE: Record<NonNullable<SupabaseSession["reason"]>, string> = {
  bridge_disabled: "Email capture is not connected for this environment.",
  not_enrolled: "Your account is not linked to a capture address yet. Ask an administrator to enrol it.",
  unavailable: "Email capture could not be reached. Try again shortly.",
};
