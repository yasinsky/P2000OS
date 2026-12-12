import assert from "node:assert/strict";
import test from "node:test";
import { findSupportSite } from "../lib/competitive-intelligence/support-site-locate";

const fakeDb = (sources: Array<{ url: string; sourceType: string }>) => ({
  prepare: (sql: string) => ({ bind: () => ({ all: async () => ({ results: sql.includes("ci_sources") ? sources : [] }) }) }),
}) as unknown as D1Database;

test("a support site registered under Sources is found first, even off the company's own domain", async () => {
  const tried: string[] = [];
  const read = async (url: string) => { tried.push(url); return url === "https://lucanet.helpcenter.example/en" ? { html: "<h2>x</h2>", finalUrl: url } : null; };
  const found = await findSupportSite({ websiteUrl: "https://www.lucanet.com", ownedDomains: [] }, fakeDb([{ url: "https://lucanet.com/blog", sourceType: "blog" }, { url: "https://lucanet.helpcenter.example/en", sourceType: "support" }]), "c1", read);
  assert.equal(found?.url, "https://lucanet.helpcenter.example/en");
  assert.deepEqual(tried, ["https://lucanet.helpcenter.example/en"]);
});

test("with no registered or scanned support site the usual subdomains are tried, and nothing found is null", async () => {
  const tried: string[] = [];
  assert.equal(await findSupportSite({ websiteUrl: "https://www.lucanet.com", ownedDomains: [] }, fakeDb([]), "c1", async (url) => { tried.push(url); return null; }), null);
  assert.deepEqual(tried, ["https://support.lucanet.com/", "https://help.lucanet.com/", "https://docs.lucanet.com/"]);
});
