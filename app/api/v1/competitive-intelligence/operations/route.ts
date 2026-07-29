import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const repository = getCiRepository();
    const url = new URL(request.url);
    await repository.reconcileStaleOperations(new Date().toISOString());
    const active = url.searchParams.get("state") === "active";
    const companyId = url.searchParams.get("companyId") || undefined;
    return NextResponse.json({
      operations: await repository.listOperations({ active, companyId }),
      executionModel: "request_owned",
      note: "Operations are durable, but work runs inside the initiating request in this deployment.",
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
