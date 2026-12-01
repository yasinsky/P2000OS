import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { dropFileFor } from "@/lib/competitive-intelligence/discovery/kit-drop-wiring";

export const dynamic = "force-dynamic";

/** One dragged-in email (.eml) or downloaded file (.pdf, .pptx). Open to every member: no capture address is needed. */
export async function POST(request: Request, context: { params: Promise<{ workstreamId: string }> }) {
  try {
    const { workstreamId } = await context.params;
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new CiValidationError("Choose a file to add.", "FILE_REQUIRED");
    return NextResponse.json(await dropFileFor(workstreamId, { name: file.name, size: file.size, bytes: await file.arrayBuffer() }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
