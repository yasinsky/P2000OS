import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseForwardedEmail } from "../lib/email-intake/parser";
import {
  mintPreviewSignedLink,
  type PreviewLinkCandidate,
  type PreviewSignedLinkDependencies,
} from "../lib/email-intake/preview-signed-link";
import {
  assertSafeEmailDocument,
  assertSafeEmailFragment,
  buildSafeEmailPreview,
  computeEmailPreviewSourceChecksum,
  createEmailPreviewArtifactPath,
  createRawEmailPreviewPath,
  PreviewPolicyError,
  renderEmailPreviewPng,
  SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
  SAFE_EMAIL_PREVIEW_HEIGHT,
  SAFE_EMAIL_PREVIEW_HTML_LIMIT_BYTES,
  SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES,
  SAFE_EMAIL_PREVIEW_STYLESHEET,
  SAFE_EMAIL_PREVIEW_WIDTH,
  sanitizeEmailBodyFragment,
  serializeEmailPreviewSource,
  sha256Base64,
  sha256Hex,
  validateEmailPreviewPng,
  type EmailPreviewSource,
} from "../supabase/functions/_shared/email-preview";
import { parseMimeMessage } from "../supabase/functions/_shared/mime-parser";

const fixtureDirectory = fileURLToPath(new URL("./fixtures/email-intake/", import.meta.url));
const baseSource: EmailPreviewSource = {
  sourceChecksum: "a".repeat(64),
  senderName: "Jane Customer",
  senderAddress: "jane@customer.example",
  subject: "Enterprise proposal",
  sentAt: "2026-08-04T09:10:11.000Z",
  bodyText: "Hello PMM team,\n\nHere is the original sender body.",
};

function pngHeader(width = SAFE_EMAIL_PREVIEW_WIDTH, height = SAFE_EMAIL_PREVIEW_HEIGHT, size = 24) {
  const bytes = new Uint8Array(size);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes.set([73, 72, 68, 82], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

test("source projection and HTML bytes are deterministic and length-framed", async () => {
  const first = await buildSafeEmailPreview(baseSource);
  const second = await buildSafeEmailPreview({ ...baseSource });
  assert.deepEqual(first.htmlBytes, second.htmlBytes);
  assert.equal(first.htmlChecksum, second.htmlChecksum);
  assert.equal(first.sourceContentChecksum, second.sourceContentChecksum);
  assert.equal(first.generationVersion, SAFE_EMAIL_PREVIEW_GENERATION_VERSION);
  assert.equal(first.sourceContentChecksum, "7fb88e31e31867ab3498a687535e1a6e81ff741cd9e369c720d8997e6184e12b");
  assert.equal(first.htmlChecksum, "f9fe6fd4df397fe28c5a08a3bbfde90326c50a8c6e8ccb25f1ae6ae353ca2ed7");
  assert.equal(first.htmlBytes.byteLength, 2433);
  const serialization = new TextDecoder().decode(serializeEmailPreviewSource(baseSource));
  assert.equal(serialization, '[["generation_version","safe-preview-v1",15],["source_checksum","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",64],["sender_name","Jane Customer",13],["sender_address","jane@customer.example",21],["subject","Enterprise proposal",19],["sent_at","2026-08-04T09:10:11.000Z",24],["body_text","Hello PMM team,\\n\\nHere is the original sender body.",50]]\n');
});

test("the canonical original body is rendered while the forwarding note stays excluded", async () => {
  const raw = await readFile(`${fixtureDirectory}plain-text.eml`, "utf8");
  const mime = await parseMimeMessage(raw);
  const parsed = parseForwardedEmail(mime.plainText);
  assert.equal(parsed.note.text, "Packaging note for the PMM team.");
  const preview = await buildSafeEmailPreview({
    ...baseSource,
    subject: parsed.original.subject.value,
    senderName: parsed.original.sender.value?.displayName ?? null,
    senderAddress: parsed.original.sender.value?.emailRaw ?? null,
    sentAt: parsed.original.sentAt.value,
    bodyText: parsed.original.bodyText.value,
  });
  assert.match(preview.html, /We need a quarterly commitment option/);
  assert.doesNotMatch(preview.html, /Packaging note for the PMM team/);
  assert.match(preview.html, /Jane Smith/);
  assert.match(preview.html, /Enterprise proposal/);
});

test("HTML-only MIME is reduced to canonical text before preview composition", async () => {
  const raw = await readFile(`${fixtureDirectory}html-only.eml`, "utf8");
  const mime = await parseMimeMessage(raw);
  const parsed = parseForwardedEmail(mime.plainText);
  const preview = await buildSafeEmailPreview({ ...baseSource, bodyText: parsed.original.bodyText.value });
  assert.doesNotMatch(preview.html, /window\.evil|<script/i);
  assert.match(preview.html, /Quarterly pricing is required/);
});

test("strict sanitizer drops loading, executable, navigation, embedded, and form surfaces", () => {
  const attacks = [
    '<script src="https://tracker.invalid/x.js">evil()</script>',
    '<style>@import "https://tracker.invalid/x.css";div{background:url(//tracker.invalid/p)}</style>',
    '<link rel="stylesheet" href="https://tracker.invalid/x.css"><base href="https://tracker.invalid/">',
    '<meta http-equiv="refresh" content="0;url=https://tracker.invalid/">',
    '<iframe src="https://tracker.invalid/"></iframe><object data="data:x"></object><embed src="blob:x">',
    '<form action="https://tracker.invalid/"><input autofocus onfocus="evil()"><button>Go</button></form>',
    '<img src="https://tracker.invalid/pixel" srcset="//tracker.invalid/2x 2x" width="1" height="1">',
    '<picture><source srcset="https://tracker.invalid/x"><img src="cid:secret"></picture>',
    '<video poster="https://tracker.invalid/p"><track src="data:text/vtt,x"></video><audio src="file:x"></audio>',
    '<svg><a xlink:href="javascript:evil()"><text>svg link</text></a></svg><math><mi>x</mi></math>',
    '<canvas>canvas</canvas><template><img src="https://tracker.invalid/"></template>',
    '<a href="javascript:evil()" ping="https://tracker.invalid/p">Visible link text</a>',
    '<div style="background:url(https://tracker.invalid/x)" data-url="https://tracker.invalid" aria-label="x" onclick="evil()">Body</div>',
    '<noscript><img src="https://tracker.invalid/noscript"></noscript>',
    '<scr<script>ipt>alert(1)</scr</script>ipt><IMG SRC="jav&#x61;script:alert(1)">',
  ];
  const sanitized = sanitizeEmailBodyFragment(attacks.join("\n"));
  assert.doesNotMatch(sanitized, /<(?:script|style|link|base|meta|iframe|object|embed|form|input|button|img|picture|source|video|audio|track|canvas|svg|math|a)\b/i);
  assert.doesNotMatch(sanitized, /\s(?:href|src|srcset|style|on\w+|data-|aria-|action|xlink:href)\s*=/i);
  assert.match(sanitized, /Visible link text/);
  assert.match(sanitized, /Body/);
  assertSafeEmailFragment(sanitized);
});

test("bounded table spans and directionality are the only retained email attributes", () => {
  const sanitized = sanitizeEmailBodyFragment('<table dir="rtl"><tr><td colspan="2" rowspan="100" class="x">Cell</td><td colspan="101">Drop span</td></tr></table>');
  assert.match(sanitized, /<table dir="rtl">/);
  assert.match(sanitized, /colspan="2"/);
  assert.match(sanitized, /rowspan="100"/);
  assert.doesNotMatch(sanitized, /class=|colspan="101"/);
  assertSafeEmailFragment(sanitized);
});

test("Unicode, empty bodies, long lines, blockquotes, tables, and nested lists remain deterministic", async () => {
  for (const bodyText of [
    "",
    "Hej 👋 — Καλημέρα — こんにちは — مرحبًا",
    "x".repeat(20_000),
    "> quoted\n\n* item one\n  * nested item",
  ]) {
    const generated = await buildSafeEmailPreview({ ...baseSource, bodyText });
    assertSafeEmailDocument(generated.html, generated.stylesheetHash);
  }
  const rich = sanitizeEmailBodyFragment("<blockquote><strong>Quote</strong></blockquote><table><thead><tr><th>A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table><ul><li>One<ol><li>Nested</li></ol></li></ul>");
  assert.match(rich, /<blockquote>/);
  assert.match(rich, /<table>/);
  assert.match(rich, /<ol>/);
});

test("post-sanitize invariant rejects a forbidden surface if one survives", async () => {
  assert.throws(
    () => assertSafeEmailFragment('<div><img src="https://tracker.invalid/pixel"></div>'),
    (error: unknown) => error instanceof PreviewPolicyError && error.code === "PREVIEW_SANITIZER_POLICY_VIOLATION",
  );
  assert.throws(
    () => assertSafeEmailFragment('<div style="color:red">x</div>'),
    (error: unknown) => error instanceof PreviewPolicyError && error.code === "PREVIEW_SANITIZER_POLICY_VIOLATION",
  );
  const generated = await buildSafeEmailPreview(baseSource);
  assert.throws(
    () => assertSafeEmailDocument(generated.html.replace(
      '<meta name="referrer" content="no-referrer">',
      '<meta http-equiv="refresh" content="0;url=https://tracker.invalid">',
    )),
    (error: unknown) => error instanceof PreviewPolicyError && error.code === "PREVIEW_SANITIZER_POLICY_VIOLATION",
  );
});

test("CSP binds exactly one application stylesheet by its SHA-256", async () => {
  const generated = await buildSafeEmailPreview(baseSource);
  const expectedHash = await sha256Base64(new TextEncoder().encode(SAFE_EMAIL_PREVIEW_STYLESHEET));
  assert.equal(generated.stylesheetHash, expectedHash);
  assert.equal((generated.html.match(/<style>/g) ?? []).length, 1);
  assert.match(generated.html, new RegExp(`style-src &#39;sha256-${expectedHash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}&#39;`));
  for (const directive of [
    "default-src &#39;none&#39;", "script-src &#39;none&#39;", "img-src &#39;none&#39;",
    "connect-src &#39;none&#39;", "form-action &#39;none&#39;", "base-uri &#39;none&#39;",
  ]) assert.match(generated.html, new RegExp(directive));
});

test("email-provided markup is escaped before the sanitizer defense-in-depth pass", async () => {
  const generated = await buildSafeEmailPreview({
    ...baseSource,
    bodyText: '<img src="https://tracker.invalid/pixel"><a href="javascript:evil()">Click</a><style>@import url(//tracker.invalid)</style>',
  });
  assert.match(generated.html, /&lt;img src=/);
  assert.doesNotMatch(generated.html, /<img\b|<a\b|<style>@import/i);
  assertSafeEmailDocument(generated.html, generated.stylesheetHash);
});

test("HTML and PNG limits reject without truncation", async () => {
  await assert.rejects(
    buildSafeEmailPreview({ ...baseSource, bodyText: "x".repeat(SAFE_EMAIL_PREVIEW_HTML_LIMIT_BYTES + 1) }),
    (error: unknown) => error instanceof PreviewPolicyError && error.code === "PREVIEW_HTML_LIMIT_EXCEEDED",
  );
  assert.throws(
    () => validateEmailPreviewPng(pngHeader(SAFE_EMAIL_PREVIEW_WIDTH, SAFE_EMAIL_PREVIEW_HEIGHT, SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES + 1)),
    (error: unknown) => error instanceof PreviewPolicyError && error.code === "PREVIEW_PNG_LIMIT_EXCEEDED",
  );
});

test("PNG validation requires the signature and exact 1200 by 1600 IHDR", () => {
  assert.deepEqual(validateEmailPreviewPng(pngHeader()), { width: 1200, height: 1600, byteSize: 24 });
  assert.throws(() => validateEmailPreviewPng(pngHeader(1199, 1600)), PreviewPolicyError);
  assert.throws(() => validateEmailPreviewPng(new Uint8Array(24)), PreviewPolicyError);
  const invalidIhdrLength = pngHeader();
  new DataView(invalidIhdrLength.buffer).setUint32(8, 12, false);
  assert.throws(() => validateEmailPreviewPng(invalidIhdrLength), PreviewPolicyError);
});

test("artifact paths are stable, tenant-scoped, content-addressed, and versioned", async () => {
  const generated = await buildSafeEmailPreview(baseSource);
  const path = createEmailPreviewArtifactPath({
    userId: "11111111-1111-4111-8111-111111111111",
    emailId: "22222222-2222-4222-8222-222222222222",
    sourceContentChecksum: generated.sourceContentChecksum,
    artifactType: "sanitized_html",
    artifactChecksum: generated.htmlChecksum,
  });
  assert.equal(path, `11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/${SAFE_EMAIL_PREVIEW_GENERATION_VERSION}/${generated.sourceContentChecksum}/sanitized-${generated.htmlChecksum}.html`);
  assert.notEqual(
    await computeEmailPreviewSourceChecksum(baseSource),
    await computeEmailPreviewSourceChecksum({ ...baseSource, subject: `${baseSource.subject}!` }),
  );
});

test("the raw as-received preview path is namespaced separately from parsed-email previews", () => {
  const path = createRawEmailPreviewPath({
    userId: "11111111-1111-4111-8111-111111111111",
    ingestionId: "33333333-3333-4333-8333-333333333333",
    checksum: "b".repeat(64),
  });
  assert.equal(path, `11111111-1111-4111-8111-111111111111/raw/33333333-3333-4333-8333-333333333333/record-${"b".repeat(64)}.png`);
});

test("renderEmailPreviewPng reports an unconfigured renderer without throwing", async () => {
  const result = await renderEmailPreviewPng(
    new TextEncoder().encode("<html></html>"),
    "c".repeat(64),
    { get: () => undefined },
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, "PREVIEW_RENDERER_UNAVAILABLE");
    assert.equal(result.transient, true);
  }
});

test("renderEmailPreviewPng validates the renderer's PNG response before returning it", async () => {
  const png = new Uint8Array(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13, false);
  png.set(new TextEncoder().encode("IHDR"), 12);
  view.setUint32(16, SAFE_EMAIL_PREVIEW_WIDTH, false);
  view.setUint32(20, SAFE_EMAIL_PREVIEW_HEIGHT, false);
  const env = { get: (name: string) => ({ EMAIL_PREVIEW_RENDERER_URL: "https://renderer.example/render", EI_PREVIEW_RENDERER_SECRET: "secret" }[name]) };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(png, {
    status: 200,
    headers: { "content-type": "image/png", "x-renderer-version": "renderer-v1" },
  })) as typeof fetch;
  try {
    const result = await renderEmailPreviewPng(new TextEncoder().encode("<html></html>"), "d".repeat(64), env);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.rendererVersion, "renderer-v1");
      assert.equal(result.bytes.byteLength, 24);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

async function signedLinkFixture(overrides: Partial<PreviewLinkCandidate> = {}) {
  const userId = "11111111-1111-4111-8111-111111111111";
  const emailId = "22222222-2222-4222-8222-222222222222";
  const bytes = new TextEncoder().encode("stored-html");
  const sourceChecksum = await computeEmailPreviewSourceChecksum(baseSource);
  const artifactChecksum = await sha256Hex(bytes);
  const candidate: PreviewLinkCandidate = {
    emailId,
    userId,
    source: baseSource,
    generationVersion: SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
    generationSourceChecksum: sourceChecksum,
    generationStatus: "completed",
    artifactType: "sanitized_html",
    artifactChecksum,
    artifactByteSize: bytes.byteLength,
    storageBucket: "email-previews",
    storagePath: `${userId}/${emailId}/${SAFE_EMAIL_PREVIEW_GENERATION_VERSION}/${sourceChecksum}/sanitized-${artifactChecksum}.html`,
    ...overrides,
  };
  return { userId, emailId, bytes, candidate };
}

test("signed-link service returns 401 before lookup for an unauthenticated request", async () => {
  let loaded = false;
  const response = await mintPreviewSignedLink({
    getAuthenticatedUserId: async () => null,
    loadCandidate: async () => { loaded = true; return null; },
    downloadArtifact: async () => null,
    createSignedUrl: async () => null,
    now: () => new Date(0),
  }, "email", "sanitized_html");
  assert.equal(response.status, 401);
  assert.equal(loaded, false);
});

test("missing, invalid-type, and cross-tenant signed-link requests share the same 404 shape", async () => {
  const fixture = await signedLinkFixture({ userId: "33333333-3333-4333-8333-333333333333" });
  const dependencies: PreviewSignedLinkDependencies = {
    getAuthenticatedUserId: async () => fixture.userId,
    loadCandidate: async () => fixture.candidate,
    downloadArtifact: async () => fixture.bytes,
    createSignedUrl: async () => "https://signed.invalid",
    now: () => new Date(0),
  };
  const [crossTenant, invalidType] = await Promise.all([
    mintPreviewSignedLink(dependencies, fixture.emailId, "sanitized_html"),
    mintPreviewSignedLink(dependencies, fixture.emailId, "source"),
  ]);
  assert.equal(crossTenant.status, 404);
  assert.equal(invalidType.status, 404);
  assert.equal(await crossTenant.text(), await invalidType.text());
});

test("stale generations, invalid paths, and mismatched stored bytes are denied before signing", async () => {
  const fixture = await signedLinkFixture({ generationSourceChecksum: "b".repeat(64) });
  let signed = false;
  const stale = await mintPreviewSignedLink({
    getAuthenticatedUserId: async () => fixture.userId,
    loadCandidate: async () => fixture.candidate,
    downloadArtifact: async () => fixture.bytes,
    createSignedUrl: async () => { signed = true; return "https://signed.invalid"; },
    now: () => new Date(0),
  }, fixture.emailId, "sanitized_html");
  assert.equal(stale.status, 404);
  assert.equal(signed, false);

  const wrongPath = await signedLinkFixture({ storagePath: `${fixture.userId}/${fixture.emailId}/wrong.html` });
  const misplaced = await mintPreviewSignedLink({
    getAuthenticatedUserId: async () => wrongPath.userId,
    loadCandidate: async () => wrongPath.candidate,
    downloadArtifact: async () => wrongPath.bytes,
    createSignedUrl: async () => { signed = true; return "https://signed.invalid"; },
    now: () => new Date(0),
  }, wrongPath.emailId, "sanitized_html");
  assert.equal(misplaced.status, 404);
  assert.equal(signed, false);

  const current = await signedLinkFixture();
  const corrupt = await mintPreviewSignedLink({
    getAuthenticatedUserId: async () => current.userId,
    loadCandidate: async () => current.candidate,
    downloadArtifact: async () => new TextEncoder().encode("wrong-bytes"),
    createSignedUrl: async () => { signed = true; return "https://signed.invalid"; },
    now: () => new Date(0),
  }, current.emailId, "sanitized_html");
  assert.equal(corrupt.status, 404);
});

test("owner-authorized current artifacts receive a 60-second no-store signed link", async () => {
  const fixture = await signedLinkFixture();
  let observedTtl = 0;
  const response = await mintPreviewSignedLink({
    getAuthenticatedUserId: async () => fixture.userId,
    loadCandidate: async () => fixture.candidate,
    downloadArtifact: async () => fixture.bytes,
    createSignedUrl: async (_path, ttl) => { observedTtl = ttl; return "https://signed.invalid/capability"; },
    now: () => new Date("2026-08-04T12:00:00.000Z"),
  }, fixture.emailId, "sanitized_html");
  assert.equal(response.status, 200);
  assert.equal(observedTtl, 60);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("pragma"), "no-cache");
  const body = await response.json();
  assert.equal(body.expiresAt, "2026-08-04T12:01:00.000Z");
  assert.equal(body.checksum, fixture.candidate.artifactChecksum);
  assert.equal(body.byteSize, fixture.bytes.byteLength);
});

test("migration encodes tenant RLS, active-job convergence, immutable artifacts, and separated dispatch", async () => {
  const sql = await readFile("supabase/migrations/20260804130000_email_intake_phase_4_safe_previews.sql", "utf8");
  const uniquenessSql = await readFile("supabase/migrations/20260804133000_email_intake_phase_4_preview_job_uniqueness.sql", "utf8");
  assert.match(sql, /alter table public\.ei_preview_generations enable row level security/i);
  assert.match(sql, /alter table public\.ei_preview_artifacts enable row level security/i);
  assert.match(sql, /ei_preview_jobs_one_active_per_email_idx/);
  assert.match(sql, /claim_ei_preview_job/);
  assert.match(sql, /ei_preview_processor_secret/);
  assert.match(sql, /email-intake-preview-processor/);
  assert.doesNotMatch(sql, /https:\/\/[a-z0-9-]+\.supabase\.co/i);
  assert.match(uniquenessSql, /drop index if exists public\.ei_processing_jobs_ingestion_type_idx/i);
  assert.match(uniquenessSql, /where job_type <> 'generate_email_preview'/i);
});

test("the preview worker cannot mutate ingestion or parsing success and does not log content", async () => {
  const source = await readFile("supabase/functions/email-intake-preview-processor/index.ts", "utf8");
  const parserSource = await readFile("supabase/functions/email-intake-processor/index.ts", "utf8");
  assert.doesNotMatch(source, /from\("ei_ingestions"\)\.update/);
  assert.doesNotMatch(source, /from\("ei_emails"\)\.update/);
  assert.doesNotMatch(source, /console\.(?:log|info|warn|error)\([^)]*(?:bodyText|htmlBytes|mime|raw)/i);
  assert.match(source, /from\("ei_processing_jobs"\)\.update/);
  assert.match(source, /from\("ei_preview_generations"\)\.update/);
  assert.match(parserSource, /sentAt: persistedEmail\.sent_at/);
  assert.doesNotMatch(parserSource, /sentAt: columns\.sentAt,[\s\S]{0,80}bodyText,/);
});
