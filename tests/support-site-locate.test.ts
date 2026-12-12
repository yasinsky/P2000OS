import assert from "node:assert/strict";
import test from "node:test";
import { findSupportSite, supportPageReader, supportSiteBlockedMessage } from "../lib/competitive-intelligence/support-site-locate";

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

test("a site that refuses through robots.txt is reported as blocked, and a capture override for that host lets it be read", async () => {
  const acquire = async (url: string, options: { robotsOverride: boolean }) => {
    if (!options.robotsOverride) throw Object.assign(new Error("disallowed"), { code: "ROBOTS_BLOCKED" });
    return { originalContent: "<h2>x</h2>", finalUrl: url };
  };
  const plain = supportPageReader({ acquire, overrideActive: async () => false });
  assert.equal(await plain.read("https://support.example.com/"), null);
  assert.match(supportSiteBlockedMessage(plain.blocked), /support\.example\.com blocks automated reading/);
  const overridden = supportPageReader({ acquire, overrideActive: async (host) => host === "support.example.com" });
  assert.equal((await overridden.read("https://support.example.com/"))?.html, "<h2>x</h2>");
  assert.equal(overridden.blocked.size, 0);
});

test("an override does not carry to another host through a redirect, and other failures are not called blocked", async () => {
  const redirected = supportPageReader({ acquire: async () => ({ originalContent: "x", finalUrl: "https://elsewhere.example.com/" }), overrideActive: async (host) => host === "support.example.com" });
  assert.equal(await redirected.read("https://support.example.com/"), null);
  const failing = supportPageReader({ acquire: async () => { throw new Error("timeout"); }, overrideActive: async () => false });
  assert.equal(await failing.read("https://support.example.com/"), null);
  assert.equal(failing.blocked.size, 0);
});
