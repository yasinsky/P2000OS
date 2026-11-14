// Client-safe: which profiles came from the admin's imported prototype (migration 0019).
export const BASELINE_PERSONA_IDS = ["cfo-martha", "head-accounting-max", "head-ir-steven", "sustainability-lead", "report-production-lead"] as const;
export function isBaselinePersonaId(id: string) {
  return (BASELINE_PERSONA_IDS as readonly string[]).includes(id);
}
