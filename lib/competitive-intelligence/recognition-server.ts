import { env } from "cloudflare:workers";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { recognizeOrganisation } from "./recognition";

const telemetry = new D1UsageEventTelemetry(env.DB);

export function recognizeOrganisationWithTelemetry(input: Record<string, unknown>) {
  return recognizeOrganisation(input, { telemetry });
}
