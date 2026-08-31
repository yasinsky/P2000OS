function titleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function workflowActionLabel(workflow: string) {
  if (workflow.startsWith("ci-company-profile-")) return "Company profile analysis";
  if (workflow.startsWith("ci-evidence-profile-proposal-")) return "Profile update proposal";
  if (workflow.startsWith("ci-evidence-")) return "Evidence analysis";
  if (workflow === "public-source-collection") return "Public source collection";
  if (workflow === "company-profile-scan") return "Company profile scan";
  return titleCase(workflow);
}

export function workflowDisplayLabel(workflow: string, companyName?: string | null) {
  const action = workflowActionLabel(workflow);
  return companyName ? `${companyName} · ${action}` : action;
}

export function taskDisplayLabel(task: string) {
  return titleCase(task);
}
