import { env } from "cloudflare:workers";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { createCompanyProfileWebSearchDiscoverer } from "./search-discovery";
import { createCompanyProfileTavilyDiscoverer } from "./tavily-discovery";

const telemetry = new D1UsageEventTelemetry(env.DB);
const webSearchDiscoverer = createCompanyProfileWebSearchDiscoverer({ telemetry });
const tavilyDiscoverer = createCompanyProfileTavilyDiscoverer({ telemetry });

// Tavily is the preferred company-research engine when configured (TAVILY_API_KEY); it
// falls back to the OpenAI web-search discoverer so discovery keeps working either way.
export const discoverCompanyProfileWithWebSearch: typeof webSearchDiscoverer = (input) =>
  process.env.TAVILY_API_KEY?.trim()
    ? tavilyDiscoverer(input)
    : webSearchDiscoverer(input);

