import { pathToFileURL } from "node:url";

export function smokeRoutes(env) {
  const required = ["SMOKE_COMPANY_ID", "SMOKE_EVIDENCE_ID"];
  for (const key of required) {
    if (!env[key]) throw new Error(`${key} must identify an existing smoke-test record.`);
  }
  // Markers must be success-only page content: a segment error boundary still
  // renders the shared shell, so shell/nav text would pass on a broken page.
  return [
    ["/", "Files, companies, sources, buyer personas and regulators in one place.", "/dataset"],
    ["/settings", "Cost &amp; currency"],
    // Rail shell (dark-launched): proves the new layout renders in production.
    ["/dataset", "Files, companies, sources, buyer personas and regulators in one place."],
    ["/exploration?tab=evidence", "Every captured version keeps its original"],
    ["/dataset?tab=regulators", "Filter updates"],
    ["/regulators", "Filter updates", "/dataset?tab=regulators"],
    ["/dashboards", "How PMM OS uses AI and what it costs"],
    ["/competitive-intelligence/issues", "Issue Center"],
    ["/dataset?tab=companies", "Tracked companies"],
    ["/dataset?tab=sources", "Configured sources"],
    ["/dataset?tab=files", "Refresh received emails"],
    ["/dataset?tab=personas", "Persona library"],
    ["/exploration?tab=statements", "Ask about the evidence"],
    [`/competitive-intelligence/companies/${encodeURIComponent(env.SMOKE_COMPANY_ID)}`, "Company profile"],
    [`/competitive-intelligence/evidence/${encodeURIComponent(env.SMOKE_EVIDENCE_ID)}`, "1 · Read the text"],
    ["/context", "Content targeting stage coverage"],
    ["/context?tab=dossiers", "Stakeholder briefings"],
    ["/context?tab=timeline", "Show stage shifts"],
    ["/context?showArchived=1", "Thinking points"],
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

// The app answers access and workspace refusals with {"error":"CODE"}; naming it shows which check refused.
export function errorCodeVerdict(body) {
  try {
    const code = JSON.parse(body)?.error;
    return typeof code === "string" && /^[A-Z0-9_]{3,64}$/.test(code) ? ` App reported error=${code}.` : "";
  } catch {
    return "";
  }
}

/** Edge-side "try again" answers. A 500, an error page or a login redirect is never retried. */
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

class TransientSmokeError extends Error {}

/**
 * Checks a page, retrying only a transient edge failure (502/503/504, a network error or a
 * timeout, or a normal HTML 200 that lacks the expected marker, as a page can briefly render
 * incomplete while the new version warms up). Right after a deploy Cloudflare can briefly answer 503 while the new version
 * rolls out; that alone should not fail the run. A page that keeps failing still does.
 */
export async function checkPageWithRetry(fetchPage, url, marker, headers, expectedRedirect, {
  retryDelaysMs = [5_000, 15_000],
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = console.log,
} = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await checkPage(fetchPage, url, marker, headers, expectedRedirect);
    } catch (error) {
      const delay = retryDelaysMs[attempt];
      if (!(error instanceof TransientSmokeError) || delay == null) throw error;
      log(`RETRY ${new URL(url).pathname} in ${delay / 1000}s: ${error.message}`);
      await sleep(delay);
    }
  }
}

export async function checkPage(fetchPage, url, marker, headers, expectedRedirect) {
  let response;
  try {
    response = await fetchPage(url, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new TransientSmokeError(`Smoke failed: ${new URL(url).pathname} (no response: ${error instanceof Error ? error.name : "error"}).`);
  }
  if (TRANSIENT_STATUSES.has(response.status)) {
    throw new TransientSmokeError(`Smoke failed: ${new URL(url).pathname} (HTTP ${response.status}).`);
  }
  if (expectedRedirect) {
    const location = response.headers.get("location");
    const target = new URL(expectedRedirect, url);
    if (response.status === 307 && location && new URL(location, url).href === target.href) {
      return checkPage(fetchPage, target, marker, headers);
    }
    throw new Error(`Smoke failed: ${new URL(url).pathname} (HTTP ${response.status}, expected redirect to ${target.pathname}).`);
  }
  const body = await response.text();
  const isHtml200 = response.status === 200 && response.headers.get("content-type")?.includes("text/html");
  if (isHtml200 && !/Worker threw exception|Error 1101|Internal Server Error/i.test(body) && !body.includes(marker)) {
    throw new TransientSmokeError(`Smoke failed: ${new URL(url).pathname} (HTTP 200, expected page content missing).`);
  }
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html") ||
      /Worker threw exception|Error 1101|Internal Server Error/i.test(body) || !body.includes(marker)) {
    const location = response.headers.get("location");
    const verdict = (location?.includes("cloudflareaccess.com") ? accessVerdict(location) : "") + errorCodeVerdict(body);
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
  for (const [path, marker, expectedRedirect] of routes) {
    await checkPageWithRetry(fetch, new URL(path, "https://app.pmm.zone"), marker, headers, expectedRedirect);
    console.log(`PASS ${path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
