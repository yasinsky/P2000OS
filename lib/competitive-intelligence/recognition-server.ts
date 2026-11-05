import { workspaceDb } from "../workspace/server";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { recognizeOrganisation } from "./recognition";

export function recognizeOrganisationWithTelemetry(input: Record<string, unknown>) {
  return recognizeOrganisation(input, { telemetry: new D1UsageEventTelemetry(workspaceDb()) });
}
