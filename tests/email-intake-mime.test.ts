import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseForwardedEmail } from "../supabase/functions/_shared/forwarded-parser";
import {
  ALLOWED_ATTACHMENT_CONTENT_TYPES,
  detectContentType,
  isAllowedAttachmentType,
  MimeProcessingError,
  parseMimeMessage,
} from "../supabase/functions/_shared/mime-parser";
import {
  parserCandidateRows,
  preserveCorrectedColumns,
  protectedParserFields,
} from "../supabase/functions/_shared/processor-logic";

const fixtureDirectory = fileURLToPath(new URL("./fixtures/email-intake/", import.meta.url));

async function fixture(name: string) {
  return readFile(`${fixtureDirectory}${name}`, "utf8");
}

test("plain MIME body feeds the unchanged forwarded-header parser", async () => {
  const mime = await parseMimeMessage(await fixture("plain-text.eml"));
  const parsed = parseForwardedEmail(mime.plainText);
  assert.equal(parsed.note.text, "Packaging note for the PMM team.");
  assert.equal(parsed.original.subject.value, "Enterprise proposal");
  assert.equal(parsed.original.sender.value?.emailNormalized, "jane@customer.com");
});

test("HTML-only MIME becomes plain text and never exposes raw markup", async () => {
  const mime = await parseMimeMessage(await fixture("html-only.eml"));
  assert.match(mime.plainText, /HTML-only note/);
  assert.doesNotMatch(mime.plainText, /<script|window\.evil|<p>/i);
  const parsed = parseForwardedEmail(mime.plainText);
  assert.equal(parsed.original.subject.value, "HTML proposal");
});

test("multipart alternative keeps the primary text/plain body", async () => {
  const mime = await parseMimeMessage(await fixture("multipart-alternative.eml"));
  assert.match(mime.plainText, /authoritative plain body/);
  assert.doesNotMatch(mime.plainText, /should not replace/);
});

test("multipart mixed decodes, sanitizes, hashes, and detects an attachment", async () => {
  const mime = await parseMimeMessage(await fixture("multipart-mixed-attachment.eml"));
  assert.equal(mime.attachments.length, 1);
  assert.equal(mime.attachments[0].filename, "Q3 plan_script_.pdf");
  assert.equal(mime.attachments[0].declaredContentType, "application/pdf");
  assert.equal(mime.attachments[0].detectedContentType, "application/pdf");
  assert.equal(mime.attachments[0].checksum.length, 64);
  assert.equal(mime.rejectedAttachments.length, 0);
});

test("attachment allowlist is based on sniffed bytes", () => {
  const encoder = new TextEncoder();
  const cases = [
    [encoder.encode("%PDF-1.7\n"), "application/pdf", true],
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png", true],
    [new Uint8Array([0xff, 0xd8, 0xff]), "image/jpeg", true],
    [encoder.encode("GIF89a"), "image/gif", true],
    [encoder.encode("RIFFxxxxWEBP"), "image/webp", true],
    [encoder.encode("name,email\nAda,ada@example.com\n"), "text/plain", true],
    [new Uint8Array([0x50, 0x4b, 0x03, 0x04]), "application/zip", false],
    [new Uint8Array([0x4d, 0x5a, 0x00, 0x01]), "application/octet-stream", false],
    [encoder.encode("#!/bin/sh\necho unsafe\n"), "text/x-script", false],
  ] as const;

  for (const [bytes, expectedType, expectedAllowed] of cases) {
    const detected = detectContentType(bytes);
    assert.equal(detected, expectedType);
    assert.equal(isAllowedAttachmentType(detected, bytes), expectedAllowed);
  }
  assert.deepEqual(
    [...ALLOWED_ATTACHMENT_CONTENT_TYPES].sort(),
    ["application/pdf", "image/gif", "image/jpeg", "image/png", "image/webp", "text/plain"],
  );
});

test("disallowed attachments are returned as metadata without their bytes", async () => {
  const raw = [
    "From: sender@example.com",
    "To: capture.hi@inbound.example.com",
    "Subject: Mixed attachment policy",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="policy"',
    "",
    "--policy",
    "Content-Type: text/plain",
    "",
    "Forwarded message body",
    "--policy",
    'Content-Type: application/zip; name="report.docx"',
    "Content-Disposition: attachment; filename=report.docx",
    "Content-Transfer-Encoding: base64",
    "",
    "UEsDBAoAAAAA",
    "--policy--",
    "",
  ].join("\r\n");
  const mime = await parseMimeMessage(raw);
  assert.equal(mime.attachments.length, 0);
  assert.deepEqual(mime.rejectedAttachments, [{
    filename: "report.docx",
    declaredContentType: "application/zip",
    detectedContentType: "application/zip",
    byteSize: 9,
    reason: "ATTACHMENT_TYPE_NOT_ALLOWED",
  }]);
  assert.equal("bytes" in mime.rejectedAttachments[0], false);
});

test("base64 and quoted-printable transfer encodings are decoded", async () => {
  const mime = await parseMimeMessage(await fixture("encoded-parts.eml"));
  assert.match(mime.plainText, /Encoded note/);
  assert.match(mime.plainText, /Quoted-printable body decoded/);
  assert.doesNotMatch(mime.plainText, /=20/);
});

test("attachment limits reject the entire message without truncation", async () => {
  await assert.rejects(
    parseMimeMessage(await fixture("oversized-attachment.eml"), { perFileBytes: 4 }),
    (error: unknown) => error instanceof MimeProcessingError && error.code === "ATTACHMENT_LIMIT_EXCEEDED",
  );
});

test("malformed or truncated multipart MIME has a stable failure code", async () => {
  await assert.rejects(
    parseMimeMessage(await fixture("malformed-truncated.eml")),
    (error: unknown) => error instanceof MimeProcessingError && error.code === "MIME_PARSE_FAILED",
  );
});

test("unsupported content-transfer encoding has a stable failure code", async () => {
  await assert.rejects(
    parseMimeMessage("From: sender@example.com\nContent-Type: text/plain\nContent-Transfer-Encoding: x-custom\n\nBody"),
    (error: unknown) => error instanceof MimeProcessingError && error.code === "UNSUPPORTED_ENCODING",
  );
});

test("re-parsing protects correction-derived columns and candidate selection", () => {
  const parsed = parseForwardedEmail(`---------- Forwarded message ---------\nFrom: Parser <parser@example.com>\nDate: 2026-08-03T10:00:00Z\nSubject: Parser subject\nTo: pmm@example.com\n\nBody`);
  const protectedFields = protectedParserFields(
    ["subject"],
    [{ field_name: "original_sender_email", source: "manual", is_selected: true }],
  );
  const rows = parserCandidateRows(parsed, protectedFields);
  assert.equal(rows.find((row) => row.fieldName === "original_subject")?.isSelected, false);
  assert.equal(rows.find((row) => row.fieldName === "original_sender")?.isSelected, false);
  assert.equal(rows.find((row) => row.fieldName === "original_body")?.isSelected, true);

  const columns = preserveCorrectedColumns({
    parsed,
    protectedFields,
    existing: {
      subject_raw: "Corrected subject",
      sent_at: "2026-08-01T08:00:00.000Z",
      original_sender_name: "Corrected Sender",
      original_sender_email_raw: "corrected@example.com",
      original_sender_email_normalized: "corrected@example.com",
    },
  });
  assert.equal(columns.subjectRaw, "Corrected subject");
  assert.equal(columns.senderEmailRaw, "corrected@example.com");
  assert.equal(columns.sentAt, "2026-08-03T10:00:00.000Z");
});

test("missing parser values remain explicit unselected candidates", () => {
  const parsed = parseForwardedEmail(`---------- Forwarded message ---------\nFrom: Parser <parser@example.com>\nSubject: Sparse forward\n\nBody`);
  const rows = parserCandidateRows(parsed, new Set());
  const missingSentAt = rows.find((row) => row.fieldName === "original_sent_at");

  assert.equal(rows.length, 6);
  assert.equal(missingSentAt?.value, null);
  assert.equal(missingSentAt?.isSelected, false);
});
