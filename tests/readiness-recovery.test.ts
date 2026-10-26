import assert from "node:assert/strict";
import test from "node:test";
import { briefReadiness, isBriefNotReady } from "../lib/competitive-intelligence/stakeholder-brief";
import { operationHref } from "../lib/competitive-intelligence/operation-navigation";
import type { CiBriefReadiness, CiOperation } from "../lib/competitive-intelligence/types";

const ready: CiBriefReadiness = {
  status: "ready", distinctEvidenceCount: 2, recentEvidenceCount: 1,
  officialEvidenceCount: 0, insightCount: 1, missing: [],
};

test("legacy outputs are unverified irrespective of a normal-looking title or source count", () => {
  for (const evidenceCount of [0, 4]) {
    assert.equal(briefReadiness({ evidenceCount }).status, "unverified");
    assert.equal(isBriefNotReady({ evidenceCount }), true);
  }
});

test("a ready snapshot requires the deterministic gate and surviving evidence links", () => {
  assert.equal(briefReadiness({ readiness: ready, evidenceCount: 2 }).status, "ready");
  for (const readiness of [
    { ...ready, distinctEvidenceCount: 1 },
    { ...ready, recentEvidenceCount: 0 },
    { ...ready, insightCount: 0 },
    { ...ready, missing: ["No official source"] },
  ]) {
    assert.equal(briefReadiness({ readiness, evidenceCount: 2 }).status, "insufficient");
  }
  assert.equal(briefReadiness({ readiness: ready, evidenceCount: 1 }).status, "insufficient");
  assert.deepEqual(briefReadiness({
    readiness: { ...ready, status: "insufficient", missing: ["Capture current evidence"] }, evidenceCount: 2,
  }).missing, ["Capture current evidence"]);
});

test("malformed saved readiness is explicitly unverified, never ready or a render crash", () => {
  for (const readiness of [{ ...ready, missing: null }, { ...ready, recentEvidenceCount: "one" }]) {
    const input = JSON.parse(JSON.stringify({ readiness, evidenceCount: 2 }));
    const result = briefReadiness(input);
    assert.equal(result.status, "unverified");
    assert.match(result.missing.join(" "), /invalid/);
  }
});

function operation(input: Partial<CiOperation> = {}): CiOperation {
  return {
    id: "op-1", operationType: "profile_scan", parentOperationId: null,
    correlationKey: null, retryOfId: null, companyId: "acme", companyName: "Acme",
    sourceId: null, evidenceId: null, scanId: null, analysisId: null,
    proposalId: null, briefId: null, state: "awaiting_review", stage: "review",
    completedUnits: 1, totalUnits: 1, message: "Review candidates", safeErrorCode: null,
    retryable: false, attemptCount: 1, initiator: "user", createdAt: "2026-10-26",
    startedAt: null, heartbeatAt: null, completedAt: null, resultRoute: null,
    resolvedByOperationId: null, ...input,
  };
}

test("review links select the exact event, Signal, proposal or scan despite generic legacy routes", () => {
  for (const [input, query] of [
    [{ operationType: "event_extraction" }, "event=op-1"],
    [{ operationType: "signal_extraction" }, "signal=op-1"],
    [{ proposalId: "proposal-1" }, "proposal=proposal-1"],
    [{ scanId: "scan-1" }, "scan=scan-1"],
  ] as const) {
    assert.equal(operationHref(operation({ ...input, resultRoute: "/competitive-intelligence/companies/acme#profile-review" })),
      `/competitive-intelligence/companies/acme?${query}#profile-review`);
  }
});

test("operation navigation repairs source recovery, retains exact results and rejects external routes", () => {
  assert.equal(operationHref(operation({ state: "failed", resultRoute: "/competitive-intelligence/companies/acme#sources" })),
    "/competitive-intelligence/companies/acme?tab=sources#add-source");
  assert.equal(operationHref(operation({ state: "succeeded", briefId: "brief-1" })), "/competitive-intelligence/briefs/brief-1");
  assert.equal(operationHref(operation({ state: "succeeded", resultRoute: "/context?tab=timeline&event=accepted" })), "/context?tab=timeline&event=accepted");
  for (const resultRoute of ["https://example.com", "//example.com", "/\\example.com"]) {
    assert.equal(operationHref(operation({ resultRoute, evidenceId: "ev-1" })), "/competitive-intelligence/evidence/ev-1");
  }
});
