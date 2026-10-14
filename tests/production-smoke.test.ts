import assert from "node:assert/strict";
import test from "node:test";
import { accessVerdict, checkPage, smokeRoutes } from "../scripts/smoke-production.mjs";

test("production smoke requires real detail records and covers all affected routes", () => {
  assert.throws(() => smokeRoutes({}), /SMOKE_COMPANY_ID/);
  const records = { SMOKE_COMPANY_ID: "company", SMOKE_EVIDENCE_ID: "evidence", SMOKE_EMAIL_ID: "email" };
  const routes = smokeRoutes({ ...records, SMOKE_COOKIE: "session" });
  assert.equal(routes.length, 19);
  assert.ok(routes.some(([path]) => path === "/email-intake/emails/email"));
  // The persona-backed routes went dark in production behind a missing schema
  // while smoke still passed; they stay covered here.
  for (const path of ["/personas", "/personas/sources", "/customer-journey", "/competitive-intelligence/personas", "/context?tab=briefs", "/context?tab=insights", "/dataset", "/regulators", "/dashboards", "/exploration?tab=evidence"]) {
    assert.ok(routes.some(([route]) => route === path), `${path} must be smoke-covered`);
  }
});

test("without a cookie the Supabase-backed email detail is skipped, not failed", () => {
  const withoutCookie = smokeRoutes({ SMOKE_COMPANY_ID: "company", SMOKE_EVIDENCE_ID: "evidence" });
  assert.equal(withoutCookie.length, 18);
  assert.ok(!withoutCookie.some(([path]) => path.startsWith("/email-intake/emails/")));
  assert.ok(withoutCookie.some(([path]) => path === "/personas"));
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

test("an Access login redirect reports whether the service token was validated", async () => {
  const meta = Buffer.from(JSON.stringify({ service_token_status: false, auth_status: "NONE" })).toString("base64url");
  const location = `https://team.cloudflareaccess.com/cdn-cgi/access/login/app.pmm.zone?meta=header.${meta}.sig`;
  assert.match(accessVerdict(location), /service_token_status=false/);
  await assert.rejects(
    checkPage(async () => new Response("", { status: 302, headers: { location } }), "https://app.pmm.zone/", "PMM OS", {}),
    /service_token_status=false/,
  );
});
