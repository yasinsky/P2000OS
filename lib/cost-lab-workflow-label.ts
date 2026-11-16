function titleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function workflowActionLabel(workflow: string) {
  if (workflow.startsWith("ci-dossier-")) return "Company dossier composition";
  if (workflow.startsWith("ci-signals-")) return "Signal extraction";
  if (workflow.startsWith("ci-event-extraction-")) return "Timeline event extraction";
  if (workflow.startsWith("ci-competitor-discovery-")) return "Competitor discovery ranking";
  if (workflow.startsWith("ci-trend-synthesis-")) return "Trend synthesis";
  if (workflow.startsWith("ci-positioning-")) return "Positioning assessment";
  if (workflow.startsWith("ci-company-profile-")) return "Company profile analysis";
  if (workflow.startsWith("ci-evidence-profile-proposal-")) return "Profile update proposal";
  if (workflow.startsWith("ci-feature-relevance-")) return "Feature relevance suggestion";
  if (workflow === "public-source-collection") return "Public source collection";
  if (workflow === "company-profile-scan") return "Company profile scan";
  const named: Record<string, string> = {
    "ci-evidence-chat": "Cited evidence reading",
    "ci-evidence-gap-search": "Public evidence gap search",
    "ci-file-titles": "File title assistance",
    "ci-regulator-highlights": "Regulatory reading",
    "ci-statement-sentiment": "Statement sentiment classification",
    "persona-wizard-draft": "Persona wizard draft",
    "competitor-discovery": "Competitor discovery",
    "organisation-recognition": "Organisation recognition",
  };
  if (Object.hasOwn(named, workflow)) return named[workflow];
  if (workflow.startsWith("ci-evidence-")) return "Evidence analysis";
  // Unknown run identifiers belong in technical details, not the action name.
  const readable = workflow.replace(/(?:[-_])?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "").replace(/[-_]+$/, "");
  return titleCase(readable) || "Other workflow";
}

export function workflowDisplayLabel(workflow: string, companyName?: string | null) {
  const action = workflowActionLabel(workflow);
  return companyName ? `${companyName} · ${action}` : action;
}

export function taskDisplayLabel(task: string) {
  return titleCase(task);
}
