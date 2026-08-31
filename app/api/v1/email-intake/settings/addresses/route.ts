import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createAndSendAddressVerification, normalizeEmail } from "@/lib/supabase/email-intake";
import { PostmarkSendError } from "@/lib/postmark/send";

export const dynamic = "force-dynamic";

const AddAddressInput = z.object({ email: z.string().email() });

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const parsed = AddAddressInput.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid email address is required." }, { status: 400 });
  }

  const emailRaw = parsed.data.email.trim();
  const emailNormalized = normalizeEmail(emailRaw);

  const { data: inserted, error: insertError } = await supabase
    .from("ei_verified_email_addresses")
    .insert({ user_id: user.id, email_raw: emailRaw, email_normalized: emailNormalized })
    .select("id")
    .single();

  if (insertError) {
    const message = insertError.code === "23505" ? "This address is already registered." : "Could not add this address.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  // The account's own sign-in email is already proven by Supabase Auth (OTP/
  // password + Cloudflare Access); no separate click-through email is needed.
  if (user.email && normalizeEmail(user.email) === emailNormalized) {
    const { error: verifyError } = await supabase
      .from("ei_verified_email_addresses")
      .update({ is_verified: true, verified_at: new Date().toISOString() })
      .eq("id", inserted.id);
    if (verifyError) {
      return NextResponse.json({ id: inserted.id, warning: "Could not auto-verify this address." }, { status: 202 });
    }
    return NextResponse.json({ id: inserted.id, autoVerified: true }, { status: 201 });
  }

  try {
    await createAndSendAddressVerification(supabase, {
      userId: user.id,
      addressId: inserted.id,
      email: emailRaw,
      requestUrl: request.url,
    });
  } catch (error) {
    // The address row stays in place (pending) - the user can retry via "Resend".
    const message = error instanceof PostmarkSendError ? error.message : "Could not send the verification email.";
    console.error(JSON.stringify({ event: "email_intake.verification_send_failed", error: message }));
    return NextResponse.json({ id: inserted.id, warning: message }, { status: 202 });
  }

  return NextResponse.json({ id: inserted.id }, { status: 201 });
}
