import { NextResponse } from "next/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { consumeAddressVerificationToken } from "@/lib/supabase/email-intake";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const settingsUrl = new URL("/email-intake/settings", url.origin);

  if (!token) {
    settingsUrl.searchParams.set("verification", "invalid");
    return NextResponse.redirect(settingsUrl);
  }

  const supabase = createSupabaseServiceRoleClient();
  const result = await consumeAddressVerificationToken(supabase, token);

  settingsUrl.searchParams.set("verification", result.ok ? "success" : result.reason);
  return NextResponse.redirect(settingsUrl);
}
