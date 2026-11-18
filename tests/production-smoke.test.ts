import assert from "node:assert/strict";
import test from "node:test";
import { accessVerdict, errorCodeVerdict, checkPage, checkPageWithRetry, smokeRoutes } from "../scripts/smoke-production.mjs";

test("production smoke requires real detail records and covers all affected routes", () => {
  assert.throws(() => smokeRoutes({}), /SMOKE_COMPANY_ID/);
  const records = { SMOKE_COMPANY_ID: "company", SMOKE_EVIDENCE_ID: "evidence" };
  const routes = smokeRoutes({ ...records, SMOKE_COOKIE: "session" });
  assert.equal(routes.length, 23);
  assert.ok(!routes.some(([path]) => path.startsWith("/email-intake/")), "the separate email sign-in and detail pages are gone");
  assert.ok(routes.some(([path, marker]) => path === "/dataset?tab=files" && marker === "Refresh received emails"));
  // The persona-backed routes went dark in production behind a missing schema
  // while smoke still passed; they stay covered here.
  for (const path of ["/personas", "/personas/sources", "/customer-journey", "/competitive-intelligence/personas", "/context", "/dataset", "/regulators", "/dataset?tab=regulators", "/dashboards", "/exploration?tab=evidence"]) {
    assert.ok(routes.some(([route]) => route === path), `${path} must be smoke-covered`);
  }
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

test("production smoke validates the home redirect and the destination page", async () => {
  const [path, marker, expectedRedirect] = smokeRoutes({ SMOKE_COMPANY_ID: "company", SMOKE_EVIDENCE_ID: "evidence" })[0];
  assert.equal(path, "/");
  assert.equal(expectedRedirect, "/dataset");
  const headers = { Cookie: "test-session" };
  const calls: string[] = [];
  await checkPage(async (url, options) => {
    calls.push(String(url));
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers, headers);
    return calls.length === 1
      ? new Response(null, { status: 307, headers: { location: "/dataset" } })
      : new Response("Files, companies, sources, buyer personas and regulators in one place.", { headers: { "content-type": "text/html" } });
  }, "https://app.pmm.zone/", marker, headers, expectedRedirect);
  assert.deepEqual(calls, ["https://app.pmm.zone/", "https://app.pmm.zone/dataset"]);
});

test("home smoke rejects unexpected redirects and broken destination pages", async () => {
  const marker = "Files, companies, sources and buyer personas in one place.";
  for (const [status, location] of [
    [307, "/login"],
    [307, "https://other.example/dataset"],
    [307, "https://team.cloudflareaccess.com/cdn-cgi/access/login"],
    [307, "/dataset?unexpected=1"],
    [307, ""],
    [302, "/dataset"],
    [200, "/dataset"],
  ] as const) {
    await assert.rejects(
      checkPage(async () => new Response(null, { status, headers: { location } }), "https://app.pmm.zone/", marker, {}, "/dataset"),
      /Smoke failed/,
    );
  }
  for (const destination of [
    new Response(null, { status: 307, headers: { location: "/login" } }),
    new Response("Internal Server Error", { headers: { "content-type": "text/html" } }),
    new Response("Shared shell only", { headers: { "content-type": "text/html" } }),
  ]) {
    await assert.rejects(
      checkPage(async (url) => new URL(url).pathname === "/"
        ? new Response(null, { status: 307, headers: { location: "/dataset" } })
        : destination, "https://app.pmm.zone/", marker, {}, "/dataset"),
      /Smoke failed/,
    );
  }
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

test("smoke retries a brief 503 or missing marker after a deploy but still fails a page that stays broken", async () => {
  const page = () => new Response("<h2>Cost &amp; currency</h2>", { headers: { "content-type": "text/html" } });
  const quiet = { sleep: async () => undefined, log: () => undefined };
  let calls = 0;
  await checkPageWithRetry(async () => (calls += 1) === 1 ? new Response("", { status: 503 }) : page(),
    "https://app.pmm.zone/settings", "Cost &amp; currency", {}, undefined, quiet);
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(checkPageWithRetry(async () => { calls += 1; return new Response("", { status: 503 }); },
    "https://app.pmm.zone/settings", "Cost &amp; currency", {}, undefined, quiet), /HTTP 503/);
  assert.equal(calls, 3);

  calls = 0;
  await checkPageWithRetry(async () => { if ((calls += 1) === 1) throw new TypeError("fetch failed"); return page(); },
    "https://app.pmm.zone/settings", "Cost &amp; currency", {}, undefined, quiet);
  assert.equal(calls, 2);

  // A normal HTML page that briefly lacks its marker is retried, and passes once the marker shows.
  calls = 0;
  await checkPageWithRetry(async () => (calls += 1) === 1
    ? new Response("Shared shell only", { headers: { "content-type": "text/html" } }) : page(),
  "https://app.pmm.zone/settings", "Cost &amp; currency", {}, undefined, quiet);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(checkPageWithRetry(async () => { calls += 1; return new Response("Shared shell only", { headers: { "content-type": "text/html" } }); },
    "https://app.pmm.zone/settings", "Cost &amp; currency", {}, undefined, quiet), /expected page content missing/);
  assert.equal(calls, 3);

  // Real breakage is not retried: a 500, an error page, a login redirect.
  for (const response of [
    new Response("Internal Server Error", { status: 500 }),
    new Response("Worker threw exception", { headers: { "content-type": "text/html" } }),
    new Response("", { status: 302 }),
  ]) {
    calls = 0;
    await assert.rejects(checkPageWithRetry(async () => { calls += 1; return response; },
      "https://app.pmm.zone/settings", "Cost &amp; currency", {}, undefined, quiet), /Smoke failed/);
    assert.equal(calls, 1);
  }
});

test("an app error code is named in the smoke failure, other bodies are not", () => {
  assert.equal(errorCodeVerdict('{"error":"ACCESS_ASSERTION_REJECTED"}'), " App reported error=ACCESS_ASSERTION_REJECTED.");
  assert.equal(errorCodeVerdict('{"error":"anything <script> goes"}'), "");
  assert.equal(errorCodeVerdict("<html>Forbidden</html>"), "");
});
