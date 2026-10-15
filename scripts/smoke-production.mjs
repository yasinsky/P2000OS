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
    // Rail shell (dark-launched): proves the new layout renders in production.
    ["/dataset", "Companies, sources, incoming email and buyer personas in one place."],
    ["/exploration?tab=evidence", "Every captured version keeps its original"],
    ["/regulators", "Filter updates"],
    ["/dashboards", "How PMM OS uses AI and what it costs"],
    ["/competitive-intelligence/issues", "Issue Center"],
    ["/dataset?tab=companies", "Tracked companies"],
    ["/dataset?tab=sources", "Configured sources"],
    ["/dataset?tab=files", "Convert content into dataset"],
    ["/dataset?tab=personas", "Persona library"],
    ["/exploration?tab=statements", "Ask about the evidence"],
    [`/competitive-intelligence/companies/${encodeURIComponent(env.SMOKE_COMPANY_ID)}`, "Company profile"],
    [`/competitive-intelligence/evidence/${encodeURIComponent(env.SMOKE_EVIDENCE_ID)}`, "Normalized readable text"],
    ...(env.SMOKE_COOKIE ? [[`/email-intake/emails/${encodeURIComponent(env.SMOKE_EMAIL_ID)}`, "Field provenance"]] : []),
    ["/context?tab=briefs", "Stakeholder briefings"],
    ["/context?tab=insights", "Thinking points, ranked"],
    ["/competitive-intelligence/personas", "Give every signal buyer context"],
    ["/personas", "Know the people behind the decision"],
    ["/personas/sources", "The research behind the roles"],
    ["/customer-journey", "Connect the buyer to the journey"],
  ];
}

// Access states whether it validated a service token in the meta JWT of its
// login redirect. Surfacing it distinguishes a rejected credential from a
// policy that does not match, which a bare 302 cannot.
export function accessVerdict(location) {
  try {
    const meta = new URL(location).searchParams.get("meta");
    const payload = meta?.split(".")[1];
    if (!payload) return "";
    const json = JSON.parse(Buffer.from(payload, "base64url").toString());
    return ` Access reported service_token_status=${json.service_token_status}, auth_status=${json.auth_status}.`;
  } catch {
    return "";
  }
}

export async function checkPage(fetchPage, url, marker, headers) {
  const response = await fetchPage(url, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const body = await response.text();
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html") ||
      /Worker threw exception|Error 1101|Internal Server Error/i.test(body) || !body.includes(marker)) {
    const location = response.headers.get("location");
    const verdict = location?.includes("cloudflareaccess.com") ? accessVerdict(location) : "";
    throw new Error(`Smoke failed: ${new URL(url).pathname} (HTTP ${response.status}, expected page content missing or error). Login redirects do not count as success.${verdict}`);
  }
}

export async function main(env = process.env) {
  const routes = smokeRoutes(env);
  // Secrets come from the runner environment; never print credentials or response bodies.
  // Trimmed because secret-store paste commonly carries trailing whitespace,
  // which Access rejects indistinguishably from a wrong value.
  const headers = {};
  const cookie = env.SMOKE_COOKIE?.trim();
  const clientId = env.SMOKE_ACCESS_CLIENT_ID?.trim();
  const clientSecret = env.SMOKE_ACCESS_CLIENT_SECRET?.trim();
  if (cookie) headers.Cookie = cookie;
  if (clientId) headers["CF-Access-Client-Id"] = clientId;
  if (clientSecret) headers["CF-Access-Client-Secret"] = clientSecret;
  if (!cookie && !(clientId && clientSecret)) {
    throw new Error("Set SMOKE_COOKIE or both SMOKE_ACCESS_CLIENT_ID and SMOKE_ACCESS_CLIENT_SECRET; every route would otherwise redirect to login.");
  }
  if (clientId && !clientId.endsWith(".access")) {
    throw new Error("SMOKE_ACCESS_CLIENT_ID must be the bare Client ID ending in .access, without the CF-Access-Client-Id: header name.");
  }
  if (!cookie) console.log("SKIP /email-intake/emails/<id> (no SMOKE_COOKIE; Supabase session required)");
  for (const [path, marker] of routes) {
    await checkPage(fetch, new URL(path, "https://app.pmm.zone"), marker, headers);
    console.log(`PASS ${path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
