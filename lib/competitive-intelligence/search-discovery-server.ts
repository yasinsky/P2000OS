import { perWorkspace, workspaceDb } from "../workspace/server";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { assertWithinMonthlyCap } from "../monthly-cap";
import { createCompanyProfileWebSearchDiscoverer } from "./search-discovery";
import { createCompanyProfileTavilyDiscoverer } from "./tavily-discovery";
import { providerKey } from "../credentials/runtime";

const discoverers = new Map<string, { webSearch: ReturnType<typeof createCompanyProfileWebSearchDiscoverer>; tavily: ReturnType<typeof createCompanyProfileTavilyDiscoverer> }>();

function discoverersForWorkspace() {
  return perWorkspace(discoverers, () => {
    const telemetry = new D1UsageEventTelemetry(workspaceDb());
    return { webSearch: createCompanyProfileWebSearchDiscoverer({ telemetry }), tavily: createCompanyProfileTavilyDiscoverer({ telemetry }) };
  });
}

// Tavily is the preferred company-research engine when configured (TAVILY_API_KEY); it
// falls back to the OpenAI web-search discoverer so discovery keeps working either way.
export const discoverCompanyProfileWithWebSearch: ReturnType<typeof createCompanyProfileWebSearchDiscoverer> = async (input) => {
  await assertWithinMonthlyCap(workspaceDb(), new Date(), providerKey("tavily") ? ["tavily"] : ["openai"]);
  const { webSearch, tavily } = discoverersForWorkspace();
  return providerKey("tavily") ? tavily(input) : webSearch(input);
};
