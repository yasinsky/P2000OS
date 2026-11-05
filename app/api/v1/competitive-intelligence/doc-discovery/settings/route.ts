import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { providerKey } from "@/lib/credentials/runtime";
import { assertSelectable, captureAvailability } from "@/lib/competitive-intelligence/doc-discovery/capture-transport";
import { DocDiscoveryError, hostOf } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { getDocDiscoveryServices } from "@/lib/competitive-intelligence/doc-discovery/server";
import { normalizedOrganisationDomain } from "@/lib/competitive-intelligence/recognition";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

/** Which capture tools this workspace can use: its own keys first, then the shared ones. */
function captureEnvironment() {
  return { FIRECRAWL_API_KEY: providerKey("firecrawl"), BROWSERLESS_API_TOKEN: providerKey("browserless") };
}

export const dynamic = "force-dynamic";

/** Workspace-level capture tool, policy acknowledgement and per-host do-not-scan. */
export async function GET() {
  try {
    const services = getDocDiscoveryServices();
    return NextResponse.json({
      selected: await services.captureSettings.getSelected(), options: captureAvailability(captureEnvironment()),
      policyAcknowledged: await services.acknowledgement.isAcknowledged(),
      overrides: await services.ledger.listOverrides(Date.now()),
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
      const tool = assertSelectable(body.tool, captureEnvironment());
      await services.captureSettings.setSelected(tool, new Date().toISOString()); // affects jobs started afterwards only
    }
    if (body.acknowledgePolicy === true) await services.acknowledgement.acknowledge("user", new Date().toISOString());
    if (typeof body.doNotScanHost === "string") await services.policy.setDoNotScan(hostOf(`https://${body.doNotScanHost}`), body.doNotScan !== false);
    if (typeof body.overrideHost === "string") {
      const host = hostOf(`https://${body.overrideHost}`);
      const days = Number(body.overrideDays);
      if (days !== 0) {
        if (body.acceptTerms !== true || !(days >= 1 && days <= 30)) throw new DocDiscoveryError("Choose 1 to 30 days and accept the risk.", "OVERRIDE_INVALID");
        const regulators = await getCiRepository().listCompanies({ category: "industry_governance" });
        if (regulators.some((company) => normalizedOrganisationDomain(company.websiteUrl) === host.replace(/^www\./, ""))) throw new DocDiscoveryError("Regulator sites don't need an override.", "OVERRIDE_REGULATOR");
      }
      await services.policy.setOverride(host, days === 0 ? null : Date.now() + days * 86_400_000);
    }
    if (typeof body.declareHost === "string") {
      if (typeof body.companyId !== "string") throw new DocDiscoveryError("companyId is required to declare a host.", "COMPANY_REQUIRED");
      await services.loop.declareHost({ companyId: body.companyId, host: body.declareHost, note: String(body.note ?? ""), by: "user" });
    }
    return NextResponse.json({ selected: await services.captureSettings.getSelected(), options: captureAvailability(captureEnvironment()), policyAcknowledged: await services.acknowledgement.isAcknowledged(), overrides: await services.ledger.listOverrides(Date.now()) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
