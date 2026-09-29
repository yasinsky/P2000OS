import { pathToFileURL } from "node:url";

export function smokeRoutes(env) {
  // The email detail render needs a Supabase session, which only SMOKE_COOKIE
  // carries; an Access service token cannot satisfy it. Without a cookie that
  // one route is skipped rather than failing the whole deploy.
  const required = ["SMOKE_COMPANY_ID", "SMOKE_EVIDENCE_ID", ...(env.SMOKE_COOKIE ? ["SMOKE_EMAIL_ID"] : [])];
  for (const key of required) {
    if (!env[key]) throw new Error(`${key} must identify an existing smoke-test record.`);
  }
  // Markers must be success-only page content: a segment error boundary still
  // renders the shared shell, so shell/nav text would pass on a broken page.
  return [
    ["/", "PMM OS"],
    ["/email-intake/sign-in", "Sign in to manage your inbound address"],
    ["/settings", "Cost &amp; currency"],
    ["/competitive-intelligence/issues", "Issue Center"],
    ["/competitive-intelligence/companies", "Companies under watch"],
    [`/competitive-intelligence/companies/${encodeURIComponent(env.SMOKE_COMPANY_ID)}`, "Company profile"],
    [`/competitive-intelligence/evidence/${encodeURIComponent(env.SMOKE_EVIDENCE_ID)}`, "Normalized readable text"],
    ...(env.SMOKE_COOKIE ? [[`/email-intake/emails/${encodeURIComponent(env.SMOKE_EMAIL_ID)}`, "Field provenance"]] : []),
    ["/competitive-intelligence/briefing", "Company briefings"],
    ["/competitive-intelligence/personas", "Give every signal buyer context"],
    ["/personas", "Know the people behind the decision"],
    ["/personas/sources", "The research behind the roles"],
    ["/customer-journey", "Connect the buyer to the journey"],
  ];
}

export async function checkPage(fetchPage, url, marker, headers) {
  const response = await fetchPage(url, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const body = await response.text();
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html") ||
      /Worker threw exception|Error 1101|Internal Server Error/i.test(body) || !body.includes(marker)) {
    throw new Error(`Smoke failed: ${new URL(url).pathname} (HTTP ${response.status}, expected page content missing or error). Login redirects do not count as success.`);
  }
}

export async function main(env = process.env) {
  const routes = smokeRoutes(env);
  // Secrets come from the runner environment; never print credentials or response bodies.
  const headers = {};
  if (env.SMOKE_COOKIE) headers.Cookie = env.SMOKE_COOKIE;
  if (env.SMOKE_ACCESS_CLIENT_ID) headers["CF-Access-Client-Id"] = env.SMOKE_ACCESS_CLIENT_ID;
  if (env.SMOKE_ACCESS_CLIENT_SECRET) headers["CF-Access-Client-Secret"] = env.SMOKE_ACCESS_CLIENT_SECRET;
  if (!env.SMOKE_COOKIE && !(env.SMOKE_ACCESS_CLIENT_ID && env.SMOKE_ACCESS_CLIENT_SECRET)) {
    throw new Error("Set SMOKE_COOKIE or both SMOKE_ACCESS_CLIENT_ID and SMOKE_ACCESS_CLIENT_SECRET; every route would otherwise redirect to login.");
  }
  if (!env.SMOKE_COOKIE) console.log("SKIP /email-intake/emails/<id> (no SMOKE_COOKIE; Supabase session required)");
  for (const [path, marker] of routes) {
    await checkPage(fetch, new URL(path, "https://app.pmm.zone"), marker, headers);
    console.log(`PASS ${path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
