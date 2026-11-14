/**
 * Slack request authentication and the small signed values the connector hands out.
 * Slack cannot sign in through Cloudflare Access, so its signature is the only thing
 * that lets a request to /api/slack/* in.
 */

const encoder = new TextEncoder();
const MAX_SKEW_SECONDS = 60 * 5;

function hex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function sameText(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

/** Slack's v0 scheme: HMAC-SHA256 over `v0:{timestamp}:{raw body}`, rejected when older than five minutes. */
export async function verifySlackSignature(
  signingSecret: string | undefined, headers: Headers, rawBody: string, now = Date.now(),
): Promise<boolean> {
  const timestamp = headers.get("x-slack-request-timestamp") ?? "";
  const signature = headers.get("x-slack-signature") ?? "";
  if (!signingSecret || !/^\d{1,12}$/.test(timestamp) || !signature.startsWith("v0=")) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  return sameText(`v0=${await hmacHex(signingSecret, `v0:${timestamp}:${rawBody}`)}`, signature);
}

export async function signSlackRequest(signingSecret: string, timestamp: number, rawBody: string) {
  return `v0=${await hmacHex(signingSecret, `v0:${timestamp}:${rawBody}`)}`;
}

export async function sha256Hex(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export function randomToken(bytes = 24) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}

/** OAuth `state`: who started the install and until when, signed so the callback can trust it. */
export async function signState(secret: string, email: string, now = Date.now(), ttlMs = 10 * 60_000) {
  const payload = btoa(JSON.stringify({ email, exp: now + ttlMs, nonce: randomToken(8) }));
  return `${payload}.${await hmacHex(secret, `slack-oauth-state:${payload}`)}`;
}

export async function readState(secret: string, state: string, now = Date.now()): Promise<{ email: string } | null> {
  const [payload, signature] = state.split(".");
  if (!payload || !signature || !sameText(await hmacHex(secret, `slack-oauth-state:${payload}`), signature)) return null;
  try {
    const parsed = JSON.parse(atob(payload)) as { email?: unknown; exp?: unknown };
    if (typeof parsed.email !== "string" || typeof parsed.exp !== "number" || parsed.exp < now) return null;
    return { email: parsed.email };
  } catch {
    return null;
  }
}
