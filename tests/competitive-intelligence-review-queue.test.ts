import assert from "node:assert/strict";
import test from "node:test";
import { companyProfileReviewQueue } from "../lib/competitive-intelligence/profile-review-queue";
import type {
  CiCompanyFieldSuggestion,
  CiCompanyKnowledgeCandidate,
  CiCompanyProfileScan,
  CiProfileProposalRun,
} from "../lib/competitive-intelligence/types";

const version = "2026-09-17T08:00:00.000Z";
const suggestion: CiCompanyFieldSuggestion = {
  id: "field", companyId: "company", scanId: "scan", proposalRunId: null,
  fieldName: "notes", operation: "replace", suggestedValue: "New context",
  confidence: 90, rationale: "Sourced", evidenceReferences: [], status: "pending",
  rejectionReason: null, reviewedAt: null, appliedAt: null, createdAt: version,
};
const fact: CiCompanyKnowledgeCandidate = {
  id: "fact", companyId: "company", scanId: "scan", topic: "product",
  statement: "A sourced fact", confidence: 90, rationale: "Sourced",
  evidenceReferences: [], status: "pending", rejectionReason: null,
  reviewedAt: null, appliedAt: null, createdAt: version,
};
const scan: CiCompanyProfileScan = {
  id: "scan", companyId: "company", trigger: "manual", status: "pending_review",
  companyUpdatedAt: version, taskId: null, feedbackToken: null, providerId: null,
  modelId: null, policyVersion: null, instructionVersion: "1", schemaVersion: "1",
  scanVersion: "1", safeErrorCode: null, unresolvedReason: null, reviewOutcome: null,
  startedAt: version, completedAt: version, evidence: [],
  suggestions: [suggestion], knowledgeCandidates: [fact],
};
const proposal: CiProfileProposalRun = {
  id: "proposal", operationId: "operation", companyId: "company", evidenceId: "evidence",
  annotationId: null, userContext: null, companyUpdatedAt: version, version: 1,
  status: "pending_review", taskId: null, feedbackToken: null, providerId: null,
  modelId: null, policyVersion: null, instructionVersion: "1", schemaVersion: "1",
  safeErrorCode: null, unresolvedReason: null, reviewOutcome: null, createdAt: version,
  completedAt: version, suggestions: [{ ...suggestion, scanId: null, proposalRunId: "proposal" }],
};

test("the review queue includes every pending scan, knowledge fact, and evidence proposal", () => {
  const olderScan = { ...scan, id: "older-scan", suggestions: [] };
  const queue = companyProfileReviewQueue([scan, olderScan], [proposal]);
  assert.deepEqual(queue.map((group) => [group.kind, group.source.id, group.pendingCount]), [
    ["proposal", "proposal", 1], ["scan", "scan", 2], ["scan", "older-scan", 1],
  ]);
  assert.equal(queue.reduce((count, group) => count + group.pendingCount, 0), 4);
});

test("review counts exclude resolved items and runs that cannot be reviewed", () => {
  const queue = companyProfileReviewQueue([
    { ...scan, suggestions: [{ ...suggestion, status: "applied" }] },
    { ...scan, id: "completed", status: "completed" },
    { ...scan, id: "empty", suggestions: [], knowledgeCandidates: undefined },
  ], [
    { ...proposal, status: "failed" },
    { ...proposal, id: "reviewed", suggestions: [{ ...suggestion, status: "rejected" }] },
  ]);
  assert.deepEqual(queue.map((group) => [group.source.id, group.pendingCount]), [["scan", 1]]);
});

test("scan and proposal deep links prioritize a set without hiding the rest of the queue", () => {
  const olderProposal = { ...proposal, id: "older-proposal" };
  const sources = [proposal, olderProposal];
  assert.deepEqual(
    companyProfileReviewQueue([scan], sources, { scan: "scan" }).map((group) => group.source.id),
    ["scan", "proposal", "older-proposal"],
  );
  assert.deepEqual(
    companyProfileReviewQueue([scan], sources, { proposal: "older-proposal" }).map((group) => group.source.id),
    ["older-proposal", "proposal", "scan"],
  );
  assert.deepEqual(
    companyProfileReviewQueue([scan], sources, { scan: "missing" }),
    companyProfileReviewQueue([scan], sources),
  );
  assert.deepEqual(sources.map((source) => source.id), ["proposal", "older-proposal"]);
});

import { reviewCountLabel } from "../lib/competitive-intelligence/profile-review-queue";

test("review counts name their unit", () => {
  assert.equal(reviewCountLabel({ sets: 3 }), "3 proposed sets");
  assert.equal(reviewCountLabel({ sets: 1 }), "1 proposed set");
  assert.equal(reviewCountLabel({ sets: 3, decisions: 4 }), "4 proposed items in 3 sets");
  assert.equal(reviewCountLabel({ sets: 1, decisions: 1 }), "1 proposed item in 1 set");
});

import { repeatedProposals, repeatLabel } from "../lib/competitive-intelligence/profile-review-queue";

test("the same proposal in two sets is flagged on both, ignoring case and spacing", () => {
  const second = {
    ...scan, id: "scan-2",
    suggestions: [{ ...suggestion, id: "field-2", suggestedValue: "  new   CONTEXT " }],
    knowledgeCandidates: [{ ...fact, id: "fact-2", statement: "A different fact" }],
  };
  const repeats = repeatedProposals(companyProfileReviewQueue([scan, second], [proposal]));
  assert.equal(repeats.field, 2);
  assert.equal(repeats["field-2"], 2);
  assert.equal(repeats.fact, undefined);
  assert.equal(repeats["fact-2"], undefined);
  assert.equal(repeatLabel(1), "Also proposed in 1 other set");
});

test("a single set never flags its own proposals", () => {
  assert.deepEqual(repeatedProposals(companyProfileReviewQueue([scan], [])), {});
});

import { repeatedProposalDetails } from "../lib/competitive-intelligence/profile-review-queue";

test("copies of one proposal share a key, so one decision can reach them all", () => {
  const second = { ...scan, id: "scan-2", suggestions: [{ ...suggestion, id: "field-2" }], knowledgeCandidates: [] };
  const { counts, keys } = repeatedProposalDetails(companyProfileReviewQueue([scan, second], []));
  assert.equal(keys.field, keys["field-2"]);
  assert.equal(counts.field, 1);
  assert.equal(keys.fact, undefined);
});
