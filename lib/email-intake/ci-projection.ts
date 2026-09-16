import type {
  EmailIntakeAnalysis,
  EmailIntakeAnalysisOutput,
  EmailIntakeCompanyMatch,
} from "./types";

// A later version can be "unresolved" (output: null) even when an earlier version completed
// successfully — for example because the confidential-provider approval gate
// was closed when the retry ran. Pick the latest *completed* analysis, not
// just the first row, so a failed retry never hides a usable prior analysis.
export function selectCompletedAnalysis<T extends Pick<EmailIntakeAnalysis, "status" | "output"> & { version?: number }>(
  analyses: T[],
): T | null {
  return analyses.filter((analysis) => analysis.status === "completed" && analysis.output)
    .sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0] ?? null;
}

export function selectCompletedAnalysisOutput(
  analyses: Array<Pick<EmailIntakeAnalysis, "status" | "output"> & { version?: number }>,
): EmailIntakeAnalysisOutput | null {
  return selectCompletedAnalysis(analyses)?.output ?? null;
}

// CI evidence capture — whether triggered by a confirmed company match or by
// a freshly regenerated analysis — stays gated on a human-confirmed company
// match. Regenerating an analysis must never auto-match or auto-confirm one.
export function shouldCaptureEmailIntelligence(
  matchedCompany: Pick<EmailIntakeCompanyMatch, "status"> | null | undefined,
): boolean {
  return matchedCompany?.status === "confirmed";
}
