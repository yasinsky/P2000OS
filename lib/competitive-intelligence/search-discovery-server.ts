import { env } from "cloudflare:workers";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { createCompanyProfileWebSearchDiscoverer } from "./search-discovery";

export const discoverCompanyProfileWithWebSearch =
  createCompanyProfileWebSearchDiscoverer({
    telemetry: new D1UsageEventTelemetry(env.DB),
  });
