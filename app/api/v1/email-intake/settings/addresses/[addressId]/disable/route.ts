import { NextResponse } from "next/server";
import { getSupabaseSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ addressId: string }> }) {
  const { addressId } = await params;
  const { supabase, user } = await getSupabaseSession();

  if (!user) {
    return NextResponse.json({ error: "Your account is not connected to email capture." }, { status: 401 });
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
