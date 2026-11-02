import assert from "node:assert/strict";
import test from "node:test";
import { searchEvidenceGap } from "../lib/competitive-intelligence/gap-search";

test("gap search puts the company's own pages first and keeps the provider excerpt", async () => {
  const result = await searchEvidenceGap("What does Xplir publish?", { id: "c1", name: "Xplir AB", websiteUrl: "https://xplir.com" }, {
    discover: async () => ({
      providerId: "tavily", modelId: "m", queries: [], reportText: "r",
      citations: [
        { url: "https://www.linkedin.com/company/xplir", title: "Xplir", snippet: "LinkedIn page" },
        { url: "https://xplir.com/en/blog", title: "Blog", snippet: "Latest posts" },
      ],
    }),
  });
  assert.equal(result.sources[0].url, "https://xplir.com/en/blog");
  assert.equal(result.sources[0].official, true);
  assert.equal(result.sources[0].snippet, "Latest posts");
  assert.equal(result.sources[1].official, undefined);
});
