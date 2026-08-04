import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("create_ei_inbound_token");

  if (error || !data?.[0]) {
    console.error(JSON.stringify({ event: "email_intake.token_generation_failed", error: error?.message ?? "no_rows" }));
    return NextResponse.json({ error: "Could not generate an inbound token." }, { status: 500 });
  }

  const [{ token, token_hint }] = data;
  return NextResponse.json({ token, tokenHint: token_hint });
}
