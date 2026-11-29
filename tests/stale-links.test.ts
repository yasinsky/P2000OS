import assert from "node:assert/strict";
import test from "node:test";
import { staleLinksNotice } from "../lib/competitive-intelligence/stale-links";

test("a stale-links response names the problem and points at the company's Refresh links", () => {
  const notice = staleLinksNotice("/api/v1/competitive-intelligence/companies/c1/products", { linksStale: true });
  assert.match(notice?.message ?? "", /links .* could not be updated/);
  assert.equal(notice?.action?.href, "/competitive-intelligence/companies/c1#company-partners");
});

test("nothing is said when links are current or the field is absent", () => {
  assert.equal(staleLinksNotice("/x/companies/c1/products", { linksStale: false }), null);
  assert.equal(staleLinksNotice("/x/companies/c1/products", {}), null);
});
