import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createAndSendAddressVerification } from "@/lib/supabase/email-intake";
import { PostmarkSendError } from "@/lib/postmark/send";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ addressId: string }> }) {
  const { addressId } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  // RLS scopes this to the caller's own row; a mismatched ID simply returns no row.
  const { data: address, error: fetchError } = await supabase
    .from("ei_verified_email_addresses")
    .select("id, email_raw, is_verified, disabled_at")
    .eq("id", addressId)
    .maybeSingle();

  if (fetchError || !address) {
    return NextResponse.json({ error: "Address not found." }, { status: 404 });
  }
  if (address.is_verified) {
    return NextResponse.json({ error: "This address is already verified." }, { status: 400 });
  }
  if (address.disabled_at) {
    return NextResponse.json({ error: "This address is disabled." }, { status: 400 });
  }

  try {
    await createAndSendAddressVerification(supabase, {
      userId: user.id,
      addressId: address.id,
      email: address.email_raw,
      requestUrl: request.url,
    });
  } catch (error) {
    const message = error instanceof PostmarkSendError ? error.message : "Could not send the verification email.";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  return NextResponse.json({ status: "sent" });
}
