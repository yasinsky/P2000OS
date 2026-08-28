import assert from "node:assert/strict";
import test from "node:test";
import { getCostLabResolutionGuide } from "../lib/cost-lab-resolution-guide";
import type { Issue } from "../lib/types";

function issue(type: string, eventId: string | null = "event-1"): Issue {
  return {
    id: "issue-1",
    severity: "high",
    type,
    title: "Example diagnostic",
    description: "An example issue.",
    provider: "Example provider",
    workflow: "example-workflow",
    eventId,
    detectedAt: "2026-08-17T08:00:00.000Z",
    status: "open",
    suggestedAction: "Complete the documented recovery.",
    technicalDetails: "{}",
  };
}

test("routes issues with operator input to focused resolution forms", () => {
  assert.equal(getCostLabResolutionGuide(issue("missing rate")).kind, "missing-rate");
  assert.equal(getCostLabResolutionGuide(issue("currency conversion unavailable")).kind, "exchange-rate");
  assert.equal(getCostLabResolutionGuide(issue("stale data", null)).kind, "stale-rate");
});

test("provides explicit external recovery for non-replayable diagnostics", () => {
  const timeout = getCostLabResolutionGuide(issue("provider timeout"));
  assert.equal(timeout.kind, "provider-failure");
  assert.match(timeout.steps.join(" "), /cannot replay|retry/i);
  assert.equal(timeout.route, "/usage/event-1");

  const duplicate = getCostLabResolutionGuide(issue("duplicate event"));
  assert.equal(duplicate.kind, "duplicate-event");
  assert.match(duplicate.completionCheck, /duplicate/i);

  const mapping = getCostLabResolutionGuide(issue("telemetry mapping", null));
  assert.equal(mapping.kind, "telemetry-mapping");
  assert.equal(mapping.route, "/api/health");
});

test("keeps future issue types actionable with a safe manual fallback", () => {
  const fallback = getCostLabResolutionGuide(issue("new diagnostic type", null));
  assert.equal(fallback.kind, "manual");
  assert.match(fallback.steps.join(" "), /Complete the documented recovery/);
  assert.match(fallback.completionCheck, /independently reviewed/);
});
