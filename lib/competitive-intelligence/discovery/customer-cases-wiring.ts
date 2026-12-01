import { providerKey } from "../../credentials/runtime";
import { getCiRepository } from "../repository";
import { getCompetitiveIntelligenceService } from "../service";
import { CiValidationError } from "../types";
import { sameAddress } from "./customer-cases";
import { readHtml } from "./gated-downloads-wiring";
import { confirmCustomerCases, proposeCustomerCases, type CasesConfirmDeps, type CasesDeps, type CasesProposeResult } from "./customer-cases-flow";
import type { DiscoveryOrigin } from "./lifecycle";
import { tavilySearch } from "./release-notes-wiring";
import { getDiscoveryRepository } from "./server";

/** Production wiring for the customer-cases lane: the shared page reader, Tavily on the company's own domain, the source register. */

export async function proposeCustomerCasesFor(companyId: string, options: { origin: DiscoveryOrigin; refresh?: boolean }): Promise<CasesProposeResult> {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  const existing = await repository.listSources(companyId);
  const deps: CasesDeps = {
    repository: getDiscoveryRepository(), company,
    existingCanonicalUrls: new Set(existing.map((source) => source.canonicalUrl)),
    existingSourceAt: async (url) => {
      const found = existing.find((source) => sameAddress(source.canonicalUrl, url) && source.enabled);
      return found ? { id: found.id, url: found.url, label: found.label } : null;
    },
    readHtml,
    ...(providerKey("tavily") ? { search: async ({ query, domain }) => tavilySearch({ query, domain }) } : {}),
    now: () => new Date().toISOString(),
  };
  return proposeCustomerCases(deps, options);
}

/** Captures the directory page, then collects the first batch of listed stories. Whatever fails is reported, never thrown. */
export async function collectStoriesFor(sourceId: string, options: { capture: boolean }): Promise<{ captured: number; note: string | null }> {
  const service = getCompetitiveIntelligenceService();
  try {
    if (options.capture) await service.scanSource(sourceId, { userInitiated: true });
    const result = await service.collectListingItems(sourceId);
    return { captured: result.captured ?? 0, note: "reason" in result && result.reason ? String(result.reason) : null };
  } catch (error) {
    return { captured: 0, note: error instanceof Error ? error.message.slice(0, 200) : "The stories could not be collected." };
  }
}

function confirmDeps(): CasesConfirmDeps {
  const repository = getCiRepository();
  const service = getCompetitiveIntelligenceService();
  return {
    repository: getDiscoveryRepository(),
    now: () => new Date().toISOString(),
    async findSource(companyId, canonicalUrl) {
      const found = (await repository.listSources(companyId)).find((source) => source.canonicalUrl === canonicalUrl);
      return found ? { id: found.id, url: found.url, label: found.label } : null;
    },
    async createSource(input) {
      // A directory of stories is read like a blog or news index: a listing whose items are fetched one by one.
      const source = await service.createSource(input.companyId, { url: input.url, label: input.label, sourceType: "blog", cadenceHours: input.cadenceHours });
      return { id: source.id, url: source.url, label: source.label };
    },
    async noteSource(sourceId, note) {
      await repository.updateSourceRegister(sourceId, { registerNote: note, monitoringState: "monitor" }, new Date().toISOString());
    },
    firstCollect: (sourceId) => collectStoriesFor(sourceId, { capture: true }),
  };
}

export function confirmCustomerCasesFor(workstreamId: string, url: string) {
  return confirmCustomerCases(confirmDeps(), { workstreamId, url });
}
