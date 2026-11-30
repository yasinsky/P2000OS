import { workspaceDb, perWorkspace } from "../workspace/server";
import { createFirecrawlSdkClient } from "./firecrawl-client";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import {
  createFirecrawlRenderer,
  type PublicPageRenderer,
  SourceAcquisitionError,
} from "./collection";
import { keysVersion, providerKey } from "../credentials/runtime";

const rendererCache = new Map<string, PublicPageRenderer>();

export function getServerFirecrawlRenderer() {
  const apiKey = providerKey("firecrawl");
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
    : "basic";
  return perWorkspace(rendererCache, () => createFirecrawlRenderer({
    client: createFirecrawlSdkClient({ apiKey, timeoutMs: CI_RENDERER_TIMEOUT_MS }),
    proxy,
    telemetry: new D1UsageEventTelemetry(workspaceDb()),
  }), `${keysVersion()}|${apiKey.slice(-6)}`);
}

const CI_RENDERER_TIMEOUT_MS = 20_000;
