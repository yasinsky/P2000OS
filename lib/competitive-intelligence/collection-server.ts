import { env } from "cloudflare:workers";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import {
  createScrapingBeeRenderer,
  type PublicPageRenderer,
} from "./collection";

let renderer: PublicPageRenderer | undefined;

export function getServerScrapingBeeRenderer() {
  const apiKey = process.env.SCRAPINGBEE_API_KEY?.trim();
  if (!apiKey) return undefined;
  renderer ??= createScrapingBeeRenderer({
    apiKey,
    telemetry: new D1UsageEventTelemetry(env.DB),
  });
  return renderer;
}
