import { NextResponse } from "next/server";
import { getSupabaseSession } from "@/lib/supabase/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { sendManualGuideEmail } from "@/lib/email-intake/lifecycle-emails";

export const dynamic = "force-dynamic";

export async function POST() {
  const { supabase, user } = await getSupabaseSession();

  if (!user) {
    return NextResponse.json({ error: "Your account is not connected to email capture." }, { status: 401 });
  }

  const { data: verifiedAddresses, error: addressError } = await supabase
    .from("ei_verified_email_addresses")
    .select("email_raw")
    .eq("is_verified", true)
    .is("disabled_at", null);

  if (addressError) {
    return NextResponse.json({ error: "Could not load your verified addresses." }, { status: 500 });
  }

  const emails = (verifiedAddresses ?? []).map((address) => address.email_raw);
  if (!emails.length) {
    return NextResponse.json({ error: "Verify an address in step 1 before requesting the guide." }, { status: 400 });
  }

  try {
    // The lifecycle-email claim RPC is service-role-only, consistent with its
    // other (backend-triggered) callers; the session above already
    // authenticated this specific user before we act on their behalf.
    const serviceRoleClient = createSupabaseServiceRoleClient();
    const result = await sendManualGuideEmail(serviceRoleClient, { userId: user.id, emails });
    return NextResponse.json({
      ...result,
      message: result.complete
        ? "The provider has accepted the guide for every current verified recipient. Inbox delivery is not confirmed."
        : "Some guide recipients still need attention. Confirmed failures can be retried; in-progress or unknown outcomes are not resent.",
    });
  } catch (error) {
    console.error({ event: "email_intake.manual_guide_send_failed", error: error instanceof Error ? error.message : "Unknown error" });
    return NextResponse.json({ error: "Could not finish the guide request. Reload delivery status before retrying; confirmed submissions will not be sent again." }, { status: 502 });
  }
}
