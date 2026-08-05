import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatCaptureAddress } from "@/supabase/functions/_shared/capture-address";

export const dynamic = "force-dynamic";

const CAPTURE_DOMAIN = process.env.POSTMARK_CAPTURE_DOMAIN
  ?? process.env.POSTMARK_INBOUND_DOMAIN
  ?? "inbound.pmm.zone";
const CAPTURE_SUFFIX = process.env.POSTMARK_CAPTURE_SUFFIX ?? "hi";

// Escapes vCard field values per RFC 6350 (backslash, comma, semicolon, newline).
function escapeVCardValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;").replace(/\r?\n/g, "\\n");
}

export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { data: activeHandle } = await supabase
    .from("ei_capture_handles")
    .select("handle")
    .eq("status", "active")
    .maybeSingle();

  if (!activeHandle?.handle) {
    return NextResponse.json({ error: "Choose your capture address first." }, { status: 400 });
  }

  const address = formatCaptureAddress(activeHandle.handle, CAPTURE_SUFFIX, CAPTURE_DOMAIN);
  const vcard = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${escapeVCardValue("Email Intake")}`,
    `EMAIL;TYPE=INTERNET:${address}`,
    `NOTE:${escapeVCardValue("Forward or CC evidence here to preserve it in Email Intake.")}`,
    "END:VCARD",
    "",
  ].join("\r\n");

  return new NextResponse(vcard, {
    status: 200,
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": `attachment; filename="email-intake-address.vcf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
