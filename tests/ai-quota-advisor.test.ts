import assert from "node:assert/strict";
import test from "node:test";
import {
  AiQuotaAdvisor,
  calculateSuggestedQuotaMicros,
  InMemoryAiQuotaAdvisorRepository,
  MIN_SAMPLE,
  SAMPLE_WINDOW,
  taskKindScopeId,
} from "../lib/ai-routing/quota-advisor";

const NOW = "2026-09-15T12:00:00.000Z";
const scopeId = taskKindScopeId("email-intake", "reasoning");

function attempt(
  index: number,
  costMicros = 10_000,
  completedAt = new Date(Date.parse(NOW) - index * 60_000).toISOString(),
) {
  return {
    moduleId: "email-intake",
    taskKind: "reasoning",
    completedAt,
    reportedCostUsdMicros: costMicros,
  };
}

test("suggestion algorithm gates at four samples and handles 0, 1, 3, 4, and 20", () => {
  assert.equal(calculateSuggestedQuotaMicros([], 0, 2), null);
  assert.equal(calculateSuggestedQuotaMicros([10_000], 1, 2), null);
  assert.equal(calculateSuggestedQuotaMicros([10_000, 10_000, 10_000], 3, 2), null);
  assert.equal(
    calculateSuggestedQuotaMicros(Array.from({ length: MIN_SAMPLE }, () => 10_000), 4, 2),
    100_000,
  );
  assert.equal(
    calculateSuggestedQuotaMicros(Array.from({ length: SAMPLE_WINDOW }, () => 50_000), 20, 2),
    1_500_000,
  );
});

test("an expensive outlier raises rather than suppresses the guarded suggestion", () => {
  const baseline = calculateSuggestedQuotaMicros(Array.from({ length: 20 }, () => 10_000), 20, 2)!;
  const withOutlier = calculateSuggestedQuotaMicros(
    [...Array.from({ length: 19 }, () => 10_000), 500_000],
    20,
    2,
  )!;
  assert.ok(withOutlier > baseline);
  assert.equal(withOutlier, 1_040_000);
});

test("suggestions never exceed the router absolute ceiling", () => {
  assert.equal(
    calculateSuggestedQuotaMicros(Array.from({ length: 20 }, () => 5_000_000), 100, 2),
    2_000_000,
  );
});

test("a scope below MIN_SAMPLE is never quota-blocked", async () => {
  const repository = new InMemoryAiQuotaAdvisorRepository();
  for (let index = 0; index < 3; index += 1) repository.addAttempt(attempt(index, 20_000));
  const ref = { scopeType: "task_kind" as const, scopeId };
  await repository.ensureScope(ref, NOW);
  await repository.saveDecision(ref, {
    state: "custom",
    quotaUsdMicros: 10_000,
    updatedAt: NOW,
  });
  const advisor = new AiQuotaAdvisor(repository, 2, () => new Date(NOW));
  assert.equal(await advisor.getCalibrationState("task_kind", scopeId), "calibrating");
  assert.deepEqual(await advisor.checkQuota("task_kind", scopeId, 1), { allowed: true });
});

test("four fixed attempts produce a deterministic quota and an accepted quota blocks excess", async () => {
  const repository = new InMemoryAiQuotaAdvisorRepository();
  for (let index = 0; index < 4; index += 1) repository.addAttempt(attempt(index, 20_000));
  const advisor = new AiQuotaAdvisor(repository, 2, () => new Date(NOW));
  const first = await advisor.getScopeView("task_kind", scopeId);
  const second = await advisor.getScopeView("task_kind", scopeId);
  assert.equal(first.calibrationState, "suggested");
  assert.equal(first.suggestedUsd, 0.12);
  assert.deepEqual(second, first);

  const accepted = await advisor.recordDecision("task_kind", scopeId, "accept");
  assert.equal(accepted.calibrationState, "accepted");
  const check = await advisor.checkQuota("task_kind", scopeId, 0.05);
  assert.equal(check.allowed, false);
  assert.equal(check.failureCategory, "TASK_BUDGET_EXCEEDED");
});

test("dismissal suppresses the card until seven days or ten additional attempts", async () => {
  const repository = new InMemoryAiQuotaAdvisorRepository();
  for (let index = 0; index < 4; index += 1) repository.addAttempt(attempt(index));
  let clock = new Date(NOW);
  const advisor = new AiQuotaAdvisor(repository, 2, () => clock);
  assert.equal((await advisor.getScopeView("task_kind", scopeId)).suggestionAvailable, true);
  const dismissed = await advisor.recordDecision("task_kind", scopeId, "dismiss");
  assert.equal(dismissed.suggestionAvailable, false);

  for (let index = 4; index < 13; index += 1) repository.addAttempt(attempt(index));
  assert.equal((await advisor.getScopeView("task_kind", scopeId)).suggestionAvailable, false);
  repository.addAttempt(attempt(13));
  const resuggested = await advisor.getScopeView("task_kind", scopeId);
  assert.equal(resuggested.suggestionAvailable, true);
  assert.equal(resuggested.sampleSizeAtSuggestion, 14);

  await advisor.recordDecision("task_kind", scopeId, "dismiss");
  clock = new Date("2026-09-22T12:00:01.000Z");
  assert.equal((await advisor.getScopeView("task_kind", scopeId)).suggestionAvailable, true);
});

test("task estimates use reported cost first and estimated cost as fallback", async () => {
  const repository = new InMemoryAiQuotaAdvisorRepository();
  repository.addAttempt(attempt(0, 20_000));
  repository.addAttempt({
    ...attempt(1),
    reportedCostUsdMicros: null,
    estimatedCostUsdMicros: 40_000,
  });
  const advisor = new AiQuotaAdvisor(repository, 2, () => new Date(NOW));
  assert.deepEqual(await advisor.estimateTaskCost("email-intake", "reasoning"), {
    estimateUsd: 0.03,
    basis: "historical",
    sampleSize: 2,
  });
  assert.deepEqual(await advisor.estimateTaskCost("email-intake", "embedding"), {
    estimateUsd: null,
    basis: "no_history",
    sampleSize: 0,
  });
});

test("quota checks share one snapshot per scope within the TTL and refresh after it", async () => {
  const repository = new InMemoryAiQuotaAdvisorRepository();
  for (let index = 0; index < 4; index += 1) repository.addAttempt(attempt(index));
  let clock = new Date(NOW);
  const advisor = new AiQuotaAdvisor(repository, 2, () => clock);
  await advisor.recordDecision("task_kind", scopeId, "accept");
  let usageReads = 0;
  const original = repository.getScopeUsage.bind(repository);
  repository.getScopeUsage = async (...args) => {
    usageReads += 1;
    return original(...args);
  };
  await Promise.all([0.001, 0.002, 0.003].map((cost) => advisor.checkQuota("task_kind", scopeId, cost)));
  const afterFirst = usageReads;
  assert.ok(afterFirst > 0);
  await advisor.checkQuota("task_kind", scopeId, 0.004);
  assert.equal(usageReads, afterFirst, "a second check inside the TTL reads nothing");
  clock = new Date(Date.parse(NOW) + 31_000);
  await advisor.checkQuota("task_kind", scopeId, 0.004);
  assert.ok(usageReads > afterFirst, "the snapshot refreshes after the TTL");
});
