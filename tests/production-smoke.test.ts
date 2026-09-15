import assert from "node:assert/strict";
import test from "node:test";
import { checkPage, smokeRoutes } from "../scripts/smoke-production.mjs";

test("production smoke requires real detail records and covers all affected routes", () => {
  assert.throws(() => smokeRoutes({}), /SMOKE_COMPANY_ID/);
  const routes = smokeRoutes({ SMOKE_COMPANY_ID: "company", SMOKE_EVIDENCE_ID: "evidence", SMOKE_EMAIL_ID: "email" });
  assert.equal(routes.length, 7);
  assert.ok(routes.some(([path]) => path === "/email-intake/emails/email"));
});

test("production smoke rejects auth redirects, 1101, and streamed error pages", async () => {
  for (const response of [
    new Response("", { status: 302 }),
    new Response("Worker threw exception Error 1101", { status: 500 }),
    new Response("Internal Server Error", { headers: { "content-type": "text/html" } }),
    new Response("Sign in", { headers: { "content-type": "text/html" } }),
  ]) {
    await assert.rejects(checkPage(async () => response, "https://app.pmm.zone/settings", "Cost &amp; currency", {}), /Smoke failed/);
  }
  await checkPage(async () => new Response("<h2>Cost &amp; currency</h2>", { headers: { "content-type": "text/html" } }), "https://app.pmm.zone/settings", "Cost &amp; currency", {});
});
