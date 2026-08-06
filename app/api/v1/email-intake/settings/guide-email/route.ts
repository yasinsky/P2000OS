import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { sendManualGuideEmail } from "@/lib/email-intake/lifecycle-emails";
import { PostmarkSendError } from "@/lib/postmark/send";

export const dynamic = "force-dynamic";

export async function POST() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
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
    if (!result.sent) {
      return NextResponse.json({ sent: false, message: "The guide was already sent." });
    }
    return NextResponse.json({ sent: true, message: `Guide sent to: ${result.recipients.join(", ")}` });
  } catch (error) {
    const message = error instanceof PostmarkSendError ? error.message : "Could not send the guide email.";
    console.error(JSON.stringify({ event: "email_intake.manual_guide_send_failed", error: message }));
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
