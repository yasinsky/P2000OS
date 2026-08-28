import type { Issue } from "./types";

export type CostLabResolutionKind =
  | "missing-rate"
  | "exchange-rate"
  | "stale-rate"
  | "provider-failure"
  | "duplicate-event"
  | "telemetry-mapping"
  | "manual";

export type CostLabResolutionGuide = {
  kind: CostLabResolutionKind;
  title: string;
  summary: string;
  steps: string[];
  completionCheck: string;
  route: string | null;
  routeLabel: string | null;
};

function normalizedType(type: string) {
  return type.trim().toLowerCase();
}

export function getCostLabResolutionGuide(issue: Issue): CostLabResolutionGuide {
  const type = normalizedType(issue.type);
  if (type === "missing rate") {
    return {
      kind: "missing-rate",
      title: "Add the missing effective rate",
      summary: "Capture the exact provider price that was valid when the event ran, then add it through a reviewed Cost Lab migration.",
      steps: [
        "Open the affected usage event and confirm the provider model identifier and event timestamp.",
        "Check the provider’s official pricing source and enter every billable rate below in USD.",
        "Use the prepared brief to add or map the model, create an effective-dated rate version, and recalculate unresolved matching events.",
        "Verify the affected event shows a rate version and an estimated USD cost before closing the issue.",
      ],
      completionCheck: "The linked event has calculation status estimated and names the new rate version.",
      route: issue.eventId ? `/usage/${issue.eventId}` : "/providers",
      routeLabel: issue.eventId ? "Inspect affected event" : "Review provider rates",
    };
  }
  if (type === "currency conversion unavailable") {
    return {
      kind: "exchange-rate",
      title: "Add the missing USD → SEK conversion",
      summary: "Record the conversion rate that was effective on the usage date without changing the stored USD cost.",
      steps: [
        "Confirm the affected event date and its resolved USD cost.",
        "Enter the USD → SEK rate, effective date, and auditable source below.",
        "Use the prepared brief to add an effective-dated exchange-rate record and recalculate only events missing SEK conversion.",
        "Verify the linked event retains its USD cost and now shows an estimated SEK cost.",
      ],
      completionCheck: "The linked event shows both USD and SEK estimates, sourced from the new effective-dated conversion.",
      route: issue.eventId ? `/usage/${issue.eventId}` : "/settings",
      routeLabel: issue.eventId ? "Inspect affected event" : "Review currency settings",
    };
  }
  if (type === "stale data") {
    return {
      kind: "stale-rate",
      title: "Re-verify the stored provider rate",
      summary: "Compare the active rate with its authoritative source and record what was verified or what must change.",
      steps: [
        "Open Providers & rates and identify the exact active product or model named by this issue.",
        "Compare every stored billing unit and price with the provider’s current official source.",
        "Enter the checked rate identifier, source, and verification note below.",
        "If pricing changed, create a new effective-dated version; otherwise update only the verification metadata through a reviewed migration.",
      ],
      completionCheck: "The active rate is no longer overdue and its source link, note, and verification date are current.",
      route: "/providers",
      routeLabel: "Open Providers & rates",
    };
  }
  if (type.includes("timeout") || type.includes("provider") || type.includes("failed")) {
    return {
      kind: "provider-failure",
      title: "Recover the failed provider operation",
      summary: "Cost Lab preserves diagnostics but cannot replay the original business action safely because it does not store its full input.",
      steps: [
        "Open the affected event and note its request, trace, workflow, retry count, and provider error.",
        "Check the provider’s status page and your runtime logs for the same timestamp and trace identifier.",
        "Fix credentials, quota, timeout, or provider availability in the owning workflow, then retry from that workflow’s supported UI or runbook.",
        "Confirm a new successful event is recorded, then attach its event or trace reference in the resolution brief.",
      ],
      completionCheck: "A new successful event exists for the intended operation and the underlying provider condition is healthy.",
      route: issue.eventId ? `/usage/${issue.eventId}` : "/usage",
      routeLabel: issue.eventId ? "Inspect failed event" : "Review usage events",
    };
  }
  if (type === "duplicate event") {
    return {
      kind: "duplicate-event",
      title: "Repair the producer’s idempotency path",
      summary: "The duplicate is evidence of a producer retry problem; deleting the diagnostic would not prevent recurrence.",
      steps: [
        "Inspect the affected event and copy its external event identifier, request ID, and trace ID.",
        "Find the producer retry path and confirm every retry reuses the original external_event_id.",
        "Add or update the producer test so two submissions of the same operation retain one Cost Lab event.",
        "Replay the test safely and attach the test or deployment reference in the resolution brief.",
      ],
      completionCheck: "A repeated submission is treated as a duplicate and does not create another usage event.",
      route: issue.eventId ? `/usage/${issue.eventId}` : "/usage",
      routeLabel: issue.eventId ? "Inspect duplicate event" : "Review usage events",
    };
  }
  if (type === "telemetry mapping") {
    return {
      kind: "telemetry-mapping",
      title: "Restore the missing Cost Lab reference mapping",
      summary: "A durable router attempt could not be normalized because a project, provider, or model reference is missing.",
      steps: [
        "Expand Technical details and identify the missing project_slug, provider_slug, or model_name.",
        "Add the missing canonical reference row through a reviewed database migration; do not rename existing identifiers in place.",
        "Run the authenticated router-attempt reconciliation endpoint from the protected operations environment.",
        "Open health JSON and confirm unmapped_router_attempts is zero before closing the issue.",
      ],
      completionCheck: "Health reports zero unmapped router attempts and the recovered attempt appears in Usage events.",
      route: "/api/health",
      routeLabel: "Open health JSON",
    };
  }
  return {
    kind: "manual",
    title: "Complete and document the suggested recovery",
    summary: "This issue type has no safe automated action. Follow the diagnostic evidence and preserve a reviewable record of the change.",
    steps: [
      "Read the issue description, suggested action, and technical details in full.",
      "Inspect the affected usage event or owning workflow and confirm the current failure state.",
      `Complete the recommended action: ${issue.suggestedAction}`,
      "Verify the original symptom no longer occurs and attach the evidence in the resolution brief.",
    ],
    completionCheck: "The original diagnostic condition is absent and the resolution evidence can be independently reviewed.",
    route: issue.eventId ? `/usage/${issue.eventId}` : null,
    routeLabel: issue.eventId ? "Inspect affected event" : null,
  };
}
