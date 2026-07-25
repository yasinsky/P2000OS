import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("contains the complete AI Cost Lab product shell", async () => {
  const [layout, ui, page] = await Promise.all([
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/ui/AICostLab.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(layout, /AI Cost Lab · PMM OS/);
  assert.match(layout, /og\.png/);
  assert.match(page, /<AICostLab \/>/);
  assert.match(ui, /Cost & operations/);
  assert.match(ui, /Total AI spend/);
  assert.match(ui, /Cost per success/);
  assert.match(ui, /Usage ledger/);
  assert.match(ui, /Rates & fixed costs/);
  assert.match(ui, /Health & issues/);
  assert.match(ui, /Usage ingestion/);
  assert.match(ui, /PMM OS modules/);
  assert.match(ui, /AI Cost Lab · Operational/);
  assert.match(ui, /modules\/ai-cost-lab-operational/);
  assert.doesNotMatch(ui, /codex-preview|Your site is taking shape|react-loading-skeleton/i);
});

test("ships the durable event store configuration", async () => {
  const [{ default: hosting }, schema] = await Promise.all([
    import(new URL("../.openai/hosting.json", import.meta.url), {
      with: { type: "json" },
    }),
    import("node:fs/promises").then(({ readFile }) =>
      readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
    ),
  ]);

  assert.equal(hosting.d1, "DB");
  assert.match(schema, /usage_events/);
  assert.match(schema, /rate_cards/);
  assert.match(schema, /fixed_costs/);
  assert.match(schema, /cost_issues/);
});
