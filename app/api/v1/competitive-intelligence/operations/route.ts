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
    const working = url.searchParams.get("state") === "working";
    const companyId = url.searchParams.get("companyId") || undefined;
    const configuredReviewStaleAfterHours = Number(
      process.env.CI_REVIEW_STALE_AFTER_HOURS ?? 24,
    );
    const reviewStaleAfterHours = Number.isFinite(configuredReviewStaleAfterHours)
      ? Math.min(720, Math.max(1, configuredReviewStaleAfterHours))
      : 24;
    return NextResponse.json({
      operations: await repository.listOperations({ active, working, companyId, limit: 200 }),
      limit: 200,
      reviewStaleAfterHours,
      executionModel: "request_owned",
      note: "Operations are durable, but work runs inside the initiating request in this deployment.",
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
