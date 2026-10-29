import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { assertSelectable, captureAvailability } from "@/lib/competitive-intelligence/doc-discovery/capture-transport";
import { DocDiscoveryError, hostOf } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { getDocDiscoveryServices } from "@/lib/competitive-intelligence/doc-discovery/server";

export const dynamic = "force-dynamic";

/** Workspace-level capture tool, policy acknowledgement and per-host do-not-scan. */
export async function GET() {
  try {
    const services = getDocDiscoveryServices();
    return NextResponse.json({
      selected: await services.captureSettings.getSelected(), options: captureAvailability(process.env),
      policyAcknowledged: await services.acknowledgement.isAcknowledged(),
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const body = await readRequestObject(request);
    const services = getDocDiscoveryServices();
    if (typeof body.tool === "string") {
      const tool = assertSelectable(body.tool, process.env);
      await services.captureSettings.setSelected(tool, new Date().toISOString()); // affects jobs started afterwards only
    }
    if (body.acknowledgePolicy === true) await services.acknowledgement.acknowledge("user", new Date().toISOString());
    if (typeof body.doNotScanHost === "string") await services.policy.setDoNotScan(hostOf(`https://${body.doNotScanHost}`), body.doNotScan !== false);
    if (typeof body.declareHost === "string") {
      if (typeof body.companyId !== "string") throw new DocDiscoveryError("companyId is required to declare a host.", "COMPANY_REQUIRED");
      await services.loop.declareHost({ companyId: body.companyId, host: body.declareHost, note: String(body.note ?? ""), by: "user" });
    }
    return NextResponse.json({ selected: await services.captureSettings.getSelected(), options: captureAvailability(process.env), policyAcknowledged: await services.acknowledgement.isAcknowledged() });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
