import type { SupabaseSession } from "../supabase/server";
import type { GuideDelivery } from "./guide-delivery";

export type SettingsRead<T> = { available: true; value: T } | { available: false };
export type VerifiedAddress = { id: string; email_raw: string; is_verified: boolean; disabled_at: string | null; created_at: string };
export type IntakeSettings =
  | { unavailableReason: NonNullable<SupabaseSession["reason"]> }
  | { unavailableReason?: undefined; handle: SettingsRead<string | null>; addresses: SettingsRead<VerifiedAddress[]>; guide: SettingsRead<GuideDelivery[]> };

export async function loadIntakeSettings(session: Awaited<ReturnType<typeof import("../supabase/server").getSupabaseSession>>): Promise<IntakeSettings> {
  const { supabase, user, reason } = session;
  if (!user) return { unavailableReason: reason ?? "unavailable" };
  async function read<T>(resource: string, query: () => PromiseLike<{ data: T | null; error: { message: string } | null }>, empty: T): Promise<SettingsRead<T>> {
    try {
      const result = await query();
      if (result.error) throw new Error(result.error.message);
      return { available: true, value: result.data ?? empty };
    } catch (error) {
      console.error({ event: "email_intake.settings_read_failed", resource, message: error instanceof Error ? error.message : "Unknown error" });
      return { available: false };
    }
  }
  const [handle, addresses, guide] = await Promise.all([
    read<{ handle: string } | null>("handle", () => supabase.from("ei_capture_handles").select("handle").eq("status", "active").maybeSingle(), null),
    read<VerifiedAddress[]>("addresses", () => supabase.from("ei_verified_email_addresses").select("id, email_raw, is_verified, disabled_at, created_at").is("disabled_at", null).order("created_at", { ascending: true }).returns<VerifiedAddress[]>(), []),
    read<GuideDelivery[]>("guide", () => supabase.from("ei_guide_deliveries").select("recipient, state, updated_at").eq("email_type", "manual_guide_request").returns<GuideDelivery[]>(), []),
  ]);
  return { handle: handle.available ? { available: true, value: handle.value?.handle ?? null } : handle, addresses, guide };
}
