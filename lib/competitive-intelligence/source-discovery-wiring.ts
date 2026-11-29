import { getCiRepository } from "./repository";
import { getCompetitiveIntelligenceService } from "./service";
import { runSourceDiscovery } from "./source-discovery-server";
import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";
import { runTavilySearch } from "./tavily-discovery";
import { providerKey } from "../credentials/runtime";
import { assertWithinMonthlyCap } from "../monthly-cap";
import { workspaceDb } from "../workspace/server";

/** Finds pages on the company's own domain via Tavily when the site blocks our crawler. */
async function searchCompanyPages({ domain, companyName }: { domain: string; companyName: string }) {
  const apiKey = providerKey("tavily");
  if (!apiKey) return [];
  await assertWithinMonthlyCap(workspaceDb(), new Date(), ["tavily"]);
  const response = await runTavilySearch({
    query: `${companyName} release notes changelog newsroom blog documentation help center`,
    apiKey,
    searchDepth: "basic",
    maxResults: 20,
    includeAnswer: false,
    includeDomains: [domain],
  });
  return (response?.results ?? []).map((result) => result.url).filter((url): url is string => Boolean(url));
}

/**
 * "Find official sources": discovers, identity-checks and (for Tier A confirmed
 * sources only) auto-enables sources. Everything else is returned as proposals for
 * the user to add through the normal source form.
 */
export async function discoverCompanySources(companyId: string) {
  const repository = getCiRepository();
  const ci = getCompetitiveIntelligenceService();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status !== "active") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  if (!company.websiteUrl) throw new CiValidationError("Add the company's official website first.", "COMPANY_WEBSITE_REQUIRED", 422);
  const existing = await repository.listSources(companyId);
  return runSourceDiscovery({
    company,
    existingCanonicalUrls: new Set(existing.map((source) => source.canonicalUrl)),
    searchPages: searchCompanyPages,
    async addSource({ url, label, sourceClass, note }) {
      const source = await ci.createSource(companyId, { url: normalizePublicUrl(url), label, sourceType: sourceClass });
      await repository.updateSourceRegister(source.id, { registerNote: note, monitoringState: "monitor" }, new Date().toISOString());
    },
  });
}
