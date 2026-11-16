import { perWorkspace, workspaceDb } from "../workspace/server";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { createBoundedPageFetcher, createOpenAiDiscoverySearch, createTavilyDiscoverySearch } from "./competitor-discovery-providers";
import type { CiBusinessDatabaseProvider } from "./competitor-discovery";
import { createCompetitorDiscoveryAi } from "./competitor-discovery-ai";
import { OnboardingService } from "./onboarding";
import { D1OnboardingRepository } from "./onboarding-repository";
import { recognizeOrganisation } from "./recognition";
import { getCiRepository } from "./repository";
import { createCompanyProfileWebSearchDiscoverer } from "./search-discovery";
import { getCompetitiveIntelligenceService } from "./service";
import { providerKey } from "../credentials/runtime";

const storeCache = new Map<string, D1OnboardingRepository>();
const serviceCache = new Map<string, OnboardingService>();

export function getOnboardingRepository() {
  return perWorkspace(storeCache, () => new D1OnboardingRepository(workspaceDb()));
}

/** No business-database provider ships today; the interface exists and the method is skipped. */
function configuredBusinessDatabase(): CiBusinessDatabaseProvider | null {
  return null;
}

export function getOnboardingService() {
  return perWorkspace(serviceCache, buildOnboardingService);
}

function buildOnboardingService() {
  const telemetry = new D1UsageEventTelemetry(workspaceDb());
  const direct = createBoundedPageFetcher();
  // The person's own website: when it refuses the plain fetch, read it through the configured browser tool.
  const fetchPage = async (url: string) => {
    try {
      return await direct(url);
    } catch (error) {
      const fallback = await import("./blocked-page-fallback-server").then((module) => module.createBlockedPageFallback({ ownCompany: true })).catch(() => null);
      const document = fallback ? await fallback(url, "SOURCE_FETCH_FAILED").catch(() => null) : null;
      if (!document) throw error;
      return { finalUrl: document.finalUrl, html: document.originalContent };
    }
  };
  const ciRepository = getCiRepository();
  const recognize = (name: string) => recognizeOrganisation({ name, category: "competitor" }, { telemetry });
  return new OnboardingService({
    repository: ciRepository,
    service: getCompetitiveIntelligenceService(),
    store: getOnboardingRepository(),
    ownCompany: { fetchHomepage: fetchPage, recognize },
    discovery: (operationId) => {
      const tavilyKey = providerKey("tavily");
      const openAiKey = providerKey("openai");
      return {
        search: tavilyKey
          ? createTavilyDiscoverySearch({ apiKey: tavilyKey, operationId, telemetry })
          : openAiKey
            ? {
              id: "openai",
              // Resolved lazily: the own company's website is only known inside the run.
              run: async (queries, budget) => {
                const self = (await ciRepository.listCompanies()).find((company) => company.isSelf);
                if (!self?.websiteUrl) return { batches: [], queriesRun: 0 };
                return createOpenAiDiscoverySearch({
                  discoverer: createCompanyProfileWebSearchDiscoverer({ telemetry }),
                  companyName: self.name,
                  websiteUrl: self.websiteUrl,
                  operationId,
                }).run(queries, budget);
              },
            }
            : null,
        recognize: tavilyKey ? recognize : null,
        fetchPage,
        // Loaded lazily: the router pulls in every provider adapter.
        ...createCompetitorDiscoveryAi({
          operationId,
          router: () => import("../ai-routing/service").then((module) => module.getServerAiRouter() ?? null).catch(() => null),
        }),
        businessDatabase: configuredBusinessDatabase(),
      };
    },
  });
}
