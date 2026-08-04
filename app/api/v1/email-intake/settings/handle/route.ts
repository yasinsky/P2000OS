import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  captureHandleFormatError,
  formatCaptureAddress,
} from "@/supabase/functions/_shared/capture-address";

export const dynamic = "force-dynamic";

const CAPTURE_DOMAIN = process.env.POSTMARK_CAPTURE_DOMAIN
  ?? process.env.POSTMARK_INBOUND_DOMAIN
  ?? "inbound.pmm.zone";
const CAPTURE_SUFFIX = process.env.POSTMARK_CAPTURE_SUFFIX ?? "hi";

const FRIENDLY_RPC_ERRORS: Record<string, { message: string; status: number }> = {
  EI_CAPTURE_HANDLE_INVALID: {
    message: "Use 3–32 lowercase letters, numbers, and dashes only, with a letter or number at each end.",
    status: 400,
  },
  EI_CAPTURE_HANDLE_RESERVED: {
    message: "That address is reserved — try another.",
    status: 400,
  },
  EI_CAPTURE_HANDLE_TAKEN: {
    message: "That address is already taken — try another.",
    status: 409,
  },
};

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Choose a new address first." }, { status: 400 });
  }
  const handle = typeof body === "object" && body !== null && "handle" in body
    ? String(body.handle).trim()
    : "";
  const formatError = captureHandleFormatError(handle);
  if (formatError) {
    return NextResponse.json({ error: formatError }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("set_ei_capture_handle", {
    desired_handle: handle,
  });

  if (error || !data?.[0]) {
    const friendly = Object.entries(FRIENDLY_RPC_ERRORS)
      .find(([code]) => error?.message.includes(code))?.[1];
    if (friendly) {
      return NextResponse.json({ error: friendly.message }, { status: friendly.status });
    }
    console.error(JSON.stringify({
      event: "email_intake.capture_handle_change_failed",
      error: error?.message ?? "no_rows",
    }));
    return NextResponse.json({ error: "Could not change your address. Try again." }, { status: 500 });
  }

  const changedHandle = data[0].handle as string;
  return NextResponse.json({
    handle: changedHandle,
    address: formatCaptureAddress(changedHandle, CAPTURE_SUFFIX, CAPTURE_DOMAIN),
  });
}
