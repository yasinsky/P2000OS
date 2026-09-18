// D2 evidence step (Bet 6 — Richer Email Evidence via Link Capture): pulls
// EmailIntakeRawLink records from real captured emails in ei_emails, using
// the same link-detection rules as the production deterministic extractor
// (lib/email-intake/raw-evidence.ts's extractHtmlEvidence), so the fixture
// reflects actual email structure instead of an imagined one.
//
// Redaction: query-parameter VALUES are replaced with "REDACTED" (scheme,
// host, path, and parameter NAMES are kept) before anything is written to
// disk, so no raw tracking token or personal-email query value is ever
// committed. This is stricter than the shipped lib/email-intake/link-redaction.ts
// (which only swaps a link's URL for a placeholder inside AI-facing prose
// and deliberately keeps the real URL elsewhere, for live link-checking) —
// that constraint doesn't apply to a static test fixture, so we redact the
// query string outright rather than just the body-text occurrence.
//
// Usage: node scripts/harvest-email-links.mjs > /tmp/harvested-links.json
// Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import PostalMime from "postal-mime";
import { htmlToSafePlainText } from "../supabase/functions/_shared/mime-parser.ts";

function decodeAttribute(value) {
  return value.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").trim();
}

function validRemoteUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function trackedParameters(value) {
  try {
    const url = new URL(value);
    return [...url.searchParams.keys()].filter((key) =>
      key.toLowerCase().startsWith("utm_")
      || ["gclid", "fbclid", "msclkid", "mc_cid", "mc_eid"].includes(key.toLowerCase()),
    );
  } catch {
    return [];
  }
}

// Same link-detection rules as lib/email-intake/raw-evidence.ts's
// extractHtmlEvidence, minus its .slice(0, 30) — that cap exists to bound
// AI input size in production, not because links past #30 aren't real
// evidence, and truncating here would silently drop footer content
// (unsubscribe/social links are almost always last).
function extractAllLinks(html, plainText) {
  const links = new Map();
  const anchorPattern = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const url = decodeAttribute(match[1] ?? match[2] ?? match[3] ?? "");
    if (!validRemoteUrl(url)) continue;
    const label = htmlToSafePlainText(match[4] ?? "").replace(/\s+/g, " ").trim() || null;
    if (!links.has(url)) links.set(url, { label, url, trackedParameters: trackedParameters(url) });
  }
  const visibleUrlPattern = /https?:\/\/[^\s<>"')\]]+/gi;
  for (const match of plainText.matchAll(visibleUrlPattern)) {
    const url = match[0].replace(/[.,;:!?]+$/, "");
    if (validRemoteUrl(url) && !links.has(url)) links.set(url, { label: null, url, trackedParameters: trackedParameters(url) });
  }
  return [...links.values()];
}

function parseEnv(source) {
  return Object.fromEntries(source
    .split(/\r?\n/)
    .filter((line) => line && !line.trimStart().startsWith("#") && line.includes("="))
    .map((line) => {
      const separator = line.indexOf("=");
      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      return [key, value];
    }));
}

// ESP click-tracking redirects (Marketo's /e3t/Ctc/..., Eloqua's go.*/MTU0...,
// Bronto/Sailthru's /tracking/1/click/...) encode their single-use,
// per-recipient token directly in the PATH, not the query string — a plain
// query-only redaction leaves that raw token committed. Any path segment
// that looks opaque (long, no separators, encoding-like character mix)
// gets blanked the same way query values do; short/readable segments
// (e3t, Ctc, tracking, click, nrd.php, browserlink, ...) are kept because
// they're structural signal, not a token.
function looksOpaque(segment) {
  if (segment.length < 20) return false;
  return /[A-Za-z]/.test(segment) && /[0-9]/.test(segment) || /^[A-Za-z0-9_-]{28,}$/.test(segment);
}

function redactUrl(url) {
  try {
    const parsed = new URL(url);
    const paramNames = [...parsed.searchParams.keys()];
    parsed.search = "";
    parsed.hash = "";
    const query = paramNames.length ? `?${paramNames.map((name) => `${name}=REDACTED`).join("&")}` : "";
    const path = parsed.pathname.split("/").map((segment) => (looksOpaque(segment) ? "REDACTED" : segment)).join("/");
    return `${parsed.origin}${path}${query}`;
  } catch {
    return null;
  }
}

// The original marketing sender lives inside the quoted forward preamble
// ("From: Name <email>"), not the ingestion envelope header (that's always
// the person who forwarded it) and not ei_emails.original_sender_email_raw
// (only populated once AI parsing succeeds — most rows here are still
// needs_review/failed). Recover it directly from the parsed HTML/text.
function extractForwardedSender(parsed) {
  const text = parsed.text || "";
  const textLine = text.split("\n").map((l) => l.trim()).find((l) => /^From:/i.test(l));
  const source = textLine || (() => {
    const html = parsed.html || "";
    const idx = html.search(/From:/i);
    return idx >= 0 ? html.slice(idx, idx + 300).replace(/<[^>]+>/g, " ") : "";
  })();
  const decoded = source.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  const emailMatch = decoded.match(/[\w.+-]+@[\w.-]+\.\w+/);
  const nameMatch = decoded.match(/From:\s*['"]?([^<'"]+?)['"]?\s*(?:<|via|$)/i);
  return {
    senderEmail: emailMatch?.[0]?.toLowerCase() ?? null,
    senderName: nameMatch?.[1]?.trim() || null,
  };
}

async function main() {
  const env = parseEnv(await readFile(".env", "utf8"));
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
  const supabase = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: emails, error } = await supabase
    .from("ei_emails")
    .select("id, ingestion_id, subject_raw, received_at")
    .order("received_at", { ascending: false })
    .limit(500);
  if (error) throw error;

  const records = [];
  for (const email of emails) {
    const { data: ingestion } = await supabase
      .from("ei_ingestions")
      .select("raw_eml_bucket, raw_eml_path")
      .eq("id", email.ingestion_id)
      .single();
    if (!ingestion?.raw_eml_bucket || !ingestion?.raw_eml_path) continue;

    const { data: blob } = await supabase.storage.from(ingestion.raw_eml_bucket).download(ingestion.raw_eml_path);
    if (!blob) continue;

    const bytes = await blob.arrayBuffer();
    const parsed = await PostalMime.parse(bytes, { attachmentEncoding: "arraybuffer", rfc822Attachments: true });
    const html = parsed.html || "";
    const plainText = parsed.text || (html ? htmlToSafePlainText(html) : "");
    const links = extractAllLinks(html, plainText);
    const { senderEmail, senderName } = extractForwardedSender(parsed);

    records.push({
      emailId: email.id,
      sender: senderEmail,
      senderName,
      subject: parsed.subject || email.subject_raw,
      links: links.map((link) => ({
        label: link.label,
        url: redactUrl(link.url),
        trackedParameters: link.trackedParameters,
      })).filter((link) => link.url),
    });
  }

  process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
