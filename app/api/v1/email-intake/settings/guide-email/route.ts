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

  if (!user || !user.email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  try {
    // The lifecycle-email claim RPC is service-role-only, consistent with its
    // other (backend-triggered) callers; the session above already
    // authenticated this specific user before we act on their behalf.
    const serviceRoleClient = createSupabaseServiceRoleClient();
    const result = await sendManualGuideEmail(serviceRoleClient, { userId: user.id, email: user.email });
    if (!result.sent) {
      return NextResponse.json({ sent: false, message: "The guide was already sent to your account email." });
    }
    return NextResponse.json({ sent: true, message: "Sent - check your inbox." });
  } catch (error) {
    const message = error instanceof PostmarkSendError ? error.message : "Could not send the guide email.";
    console.error(JSON.stringify({ event: "email_intake.manual_guide_send_failed", error: message }));
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
