import type { SourceType } from "./types";

export function sourceTypeFromStoredCosts(
  row: Record<string, unknown>,
): SourceType {
  if (row.confirmedCostUsdMicros != null) return "confirmed";
  return row.providerReportedCostUsdMicros != null
    ? "provider-reported"
    : "estimated";
}
