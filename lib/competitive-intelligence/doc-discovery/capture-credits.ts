/** What a capture drew. Browserless reports no units per call, so its time stands in: one unit per 30 seconds. */
export function captureCredits(provider: string, reported: number | null, latencyMs: number) {
  if (reported != null) return Math.ceil(reported);
  return provider === "browserless" ? Math.max(1, Math.ceil(latencyMs / 30_000)) : 1;
}
