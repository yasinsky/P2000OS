import assert from "node:assert/strict";
import test from "node:test";
import { explainProblem, stalledWorkHint } from "../lib/problem-hints";
import { checkKeyShape } from "../lib/credentials/store";

test("known failure codes and raw reasons map to an action with a deep link", () => {
  assert.equal(explainProblem({ code: "NO_ELIGIBLE_MODEL" })?.fix?.href, "/settings?tab=keys");
  assert.equal(explainProblem({ message: "No provider attempt produced an acceptable result." })?.fix?.href, "/settings?tab=keys");
  assert.match(explainProblem({ message: "The source requires authentication or blocks access." })?.message ?? "", /Firecrawl or Browserless/);
  assert.equal(explainProblem({ message: "something unrelated" }), null);
});

test("stalled analysis points at connecting a key", () => {
  assert.equal(stalledWorkHint("analysis").fix?.href, "/settings?tab=keys");
});

test("Gemini keys in the older AIza and newer AQ. shapes are accepted; junk is not", () => {
  assert.doesNotThrow(() => checkKeyShape("google", "AIza" + "a".repeat(35)));
  assert.doesNotThrow(() => checkKeyShape("google", "AQ." + "Ab8".repeat(15)));
  assert.throws(() => checkKeyShape("google", "sk-" + "a".repeat(30)));
});

import { explainNoEligibleModel } from "../lib/ai-routing/no-model-reason";
import type { CandidateScore } from "../lib/ai-routing/contracts";

const cand = (...exclusionReasons: string[]) => ({ providerId: "p", modelId: "m", eligible: false, exclusionReasons }) as unknown as CandidateScore;

test("no eligible model names the real cause and its fix", () => {
  assert.match(explainNoEligibleModel([cand("PROVIDER_ADAPTER_UNAVAILABLE")]), /No AI key is connected/);
  const policy = explainNoEligibleModel([cand("PROVIDER_ADAPTER_UNAVAILABLE"), cand("DATA_POLICY_RESTRICTION")]);
  assert.match(policy, /approved for this kind of content/);
  assert.equal(explainProblem({ code: "NO_ELIGIBLE_MODEL", message: policy })?.message, policy);
  const budget = explainNoEligibleModel([cand("TASK_BUDGET_EXCEEDED")]);
  assert.equal(explainProblem({ message: budget })?.fix?.href, "/settings?tab=budgets");
  assert.equal(explainProblem({ message: "No AI key is connected, so no model is available to run this." })?.fix?.href, "/settings?tab=keys");
});

test("a schema failure points at models, not at the AI key", () => {
  const hint = explainProblem({ message: "The output did not satisfy the required schema." });
  assert.equal(hint?.fix?.href, "/settings?tab=models");
  assert.match(hint?.message ?? "", /not a key problem/);
  assert.match(explainProblem({ code: "RETRY_LIMIT_REACHED" })?.message ?? "", /Your key works/);
});
