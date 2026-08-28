import { env } from "cloudflare:workers";
import { Firecrawl } from "firecrawl";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import {
  createFirecrawlRenderer,
  type PublicPageRenderer,
  SourceAcquisitionError,
} from "./collection";

let renderer: PublicPageRenderer | undefined;

export function getServerFirecrawlRenderer() {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) {
    throw new SourceAcquisitionError(
      "Firecrawl is the primary collector but its API key is missing.",
      "RENDERER_NOT_CONFIGURED",
    );
  }
  const requestedProxy = process.env.COMPETITIVE_INTELLIGENCE_FIRECRAWL_PROXY?.trim();
  const proxy = requestedProxy === "basic" || requestedProxy === "stealth"
    || requestedProxy === "enhanced" || requestedProxy === "auto"
    ? requestedProxy
    : "auto";
  renderer ??= createFirecrawlRenderer({
    client: new Firecrawl({
      apiKey,
      timeoutMs: CI_RENDERER_TIMEOUT_MS,
      maxRetries: 0,
    }),
    proxy,
    telemetry: new D1UsageEventTelemetry(env.DB),
  });
  return renderer;
}

const CI_RENDERER_TIMEOUT_MS = 20_000;
