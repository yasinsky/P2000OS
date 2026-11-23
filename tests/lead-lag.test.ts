import assert from "node:assert/strict";
import test from "node:test";
import { leadLag } from "../lib/competitive-intelligence/lead-lag";

test("who moved first on a topic, how far the others lagged, and where your company stands", () => {
  const result = leadLag([
    { companyId: "a", topic: "ai", publishedAt: "2026-03-01" },
    { companyId: "b", topic: "ai", publishedAt: "2026-04-10" },
    { companyId: "self", topic: "ai", publishedAt: "2026-05-01" },
    { companyId: "b", topic: "ai", publishedAt: "2026-02-20" },
    { companyId: "a", topic: "pricing", publishedAt: "2026-06-01" },
    { companyId: "self", topic: "esg", publishedAt: "2026-06-01" },
    { companyId: "a", topic: "esg", publishedAt: "2026-06-01T09:00:00Z" },
    { companyId: "a", topic: "ai-old", publishedAt: "not a date" },
  ], "self");
  assert.deepEqual(result.map((item) => item.topic), ["ai", "esg"], "a topic with one dated company says nothing");
  const ai = result[0];
  assert.equal(ai.leaderId, "b", "a company's earliest date counts");
  assert.deepEqual(ai.positions.map((p) => [p.companyId, p.lagDays]), [["b", 0], ["a", 9], ["self", 70]]);
  assert.equal(ai.spreadDays, 70);
  assert.deepEqual(ai.self, { lagDays: 70, ahead: false });
  assert.deepEqual(result[1].self, { lagDays: 0, ahead: true }, "a same-day statement is a tie for the lead");
  assert.equal(leadLag([{ companyId: "a", topic: "t", publishedAt: "2026-01-01" }, { companyId: "b", topic: "t", publishedAt: "2026-01-05" }], null)[0].self, null);
});
