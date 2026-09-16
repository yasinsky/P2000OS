import type {
  EmailIntakeAnalysis,
  EmailIntakeAnalysisOutput,
  EmailIntakeCompanyMatch,
} from "./types";

// listAnalyses returns up to 5 rows ordered version DESC. A later version can
// be "unresolved" (output: null) even when an earlier version completed
// successfully — for example because the confidential-provider approval gate
// was closed when the retry ran. Pick the latest *completed* analysis, not
// just the first row, so a failed retry never hides a usable prior analysis.
export function selectCompletedAnalysisOutput(
  analyses: Pick<EmailIntakeAnalysis, "status" | "output">[],
): EmailIntakeAnalysisOutput | null {
  return analyses.find((analysis) => analysis.status === "completed")?.output ?? null;
}

// CI evidence capture — whether triggered by a confirmed company match or by
// a freshly regenerated analysis — stays gated on a human-confirmed company
// match. Regenerating an analysis must never auto-match or auto-confirm one.
export function shouldCaptureEmailIntelligence(
  matchedCompany: Pick<EmailIntakeCompanyMatch, "status"> | null | undefined,
): boolean {
  return matchedCompany?.status === "confirmed";
}
