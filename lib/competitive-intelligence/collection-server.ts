import { env } from "cloudflare:workers";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import {
  createScrapingBeeRenderer,
  type PublicPageRenderer,
  SourceAcquisitionError,
} from "./collection";

let renderer: PublicPageRenderer | undefined;

export function getServerScrapingBeeRenderer() {
  const apiKey = process.env.SCRAPINGBEE_API_KEY?.trim();
  if (!apiKey) {
    throw new SourceAcquisitionError(
      "ScrapingBee is the primary collector but its API key is missing.",
      "RENDERER_NOT_CONFIGURED",
    );
  }
  renderer ??= createScrapingBeeRenderer({
    apiKey,
    premiumProxy:
      process.env.COMPETITIVE_INTELLIGENCE_SCRAPINGBEE_PREMIUM_PROXY
        ?.trim()
        .toLowerCase() !== "false",
    telemetry: new D1UsageEventTelemetry(env.DB),
  });
  return renderer;
}
