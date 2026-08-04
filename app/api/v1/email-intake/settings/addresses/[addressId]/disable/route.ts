import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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

  const { error } = await supabase
    .from("ei_verified_email_addresses")
    .update({ disabled_at: new Date().toISOString() })
    .eq("id", addressId);

  if (error) {
    return NextResponse.json({ error: "Could not disable this address." }, { status: 500 });
  }

  return NextResponse.json({ status: "disabled" });
}
