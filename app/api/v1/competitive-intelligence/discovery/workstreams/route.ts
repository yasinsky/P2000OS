import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { DISCOVERY_STATES, type DiscoveryState } from "@/lib/competitive-intelligence/discovery/lifecycle";
import { getDiscoveryRepository, parseLane, parseOrigin } from "@/lib/competitive-intelligence/discovery/server";

export const dynamic = "force-dynamic";

/** Workstreams of active companies. Optional ?companyId= and ?state= (repeatable). */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const states = url.searchParams.getAll("state").filter((value): value is DiscoveryState => (DISCOVERY_STATES as readonly string[]).includes(value));
    const repository = getDiscoveryRepository();
    if (!(await repository.ready())) return NextResponse.json({ workstreams: [], ready: false });
    const workstreams = await repository.list({ states: states.length ? states : undefined, companyId: url.searchParams.get("companyId") ?? undefined });
    return NextResponse.json({ workstreams, ready: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Starts a workstream for a company and lane, or returns the one that exists. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const companyId = typeof body.companyId === "string" ? body.companyId : "";
    const company = companyId ? (await getCiRepository().listCompanies()).find((item) => item.id === companyId) : null;
    if (!company || company.status !== "active") throw new CiValidationError("Choose an active company.", "COMPANY_NOT_FOUND", 404);
    const result = await getDiscoveryRepository().ensure({ companyId, lane: parseLane(body.lane), origin: parseOrigin(body.origin), now: new Date().toISOString() });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
