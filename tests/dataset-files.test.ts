import assert from "node:assert/strict";
import test from "node:test";
import { emailMarkdown, fileTypeOf, guessCompany, pdfMarkdown, suggestLabels } from "../lib/dataset-files";
import { FileConvertError, convertFile } from "../lib/dataset-files-convert";

const companies = [
  { id: "tangelo", name: "Tangelo", websiteUrl: "https://www.tangelo-software.com/" },
  { id: "workiva", name: "Workiva Inc.", websiteUrl: "https://workiva.com" },
  { id: "lucanet", name: "Lucanet", websiteUrl: null },
];

test("only .eml, .pdf and .pptx are accepted", () => {
  assert.equal(fileTypeOf("Update.EML"), "eml");
  assert.equal(fileTypeOf("deck.pdf"), "pdf");
  assert.equal(fileTypeOf("deck.pptx"), "pptx");
  assert.equal(fileTypeOf("deck.ppt"), null);
  assert.equal(fileTypeOf("noextension"), null);
});

test("a sender on the company's own domain is the strongest match", () => {
  const guess = guessCompany(companies, { senderEmail: "news@mail.tangelo-software.com", fileName: "x.eml", subject: "Hello", text: "Workiva Workiva" });
  assert.deepEqual(guess, { companyId: "tangelo", confidence: 0.92 });
});

test("a name in the subject beats a name only in the body, and ties ask the person", () => {
  assert.equal(guessCompany(companies, { fileName: "a.eml", subject: "Lucanet webinar", text: "Tangelo" }).companyId, "lucanet");
  assert.equal(guessCompany(companies, { fileName: "a.eml", subject: "Update", text: "Tangelo and Lucanet" }).companyId, null);
  assert.deepEqual(guessCompany(companies, { fileName: "a.eml", subject: "Hi", text: "nothing relevant" }), { companyId: null, confidence: 0 });
});

test("labels are suggested deterministically from the text", () => {
  assert.deepEqual(suggestLabels("New pricing tier for the product roadmap"), ["Pricing", "Product"]);
  assert.deepEqual(suggestLabels("Hello"), []);
});

test("markdown keeps headers and says when a PDF has no text", () => {
  assert.match(emailMarkdown({ subject: "S", from: "a@b.c", to: null, date: "2026-09-01", body: "Body" }), /^# S\n\n\*\*From:\*\* a@b\.c {2}\n\*\*Date:\*\* 2026-09-01\n\nBody$/);
  assert.match(pdfMarkdown("Deck", ["", ""]), /No extractable text/);
  assert.match(pdfMarkdown("Deck", ["One", "Two"]), /## Page 2\n\nTwo/);
});

function file(name: string, content: string | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { name, size: bytes.byteLength, lastModified: Date.UTC(2026, 8, 1), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
}

test("an .eml becomes Markdown, sanitized source HTML and a company guess", async () => {
  const eml = [
    "From: Tangelo Marketing <marketing@tangelo-software.com>",
    "To: me@example.com",
    "Subject: New pricing tier",
    "Date: Tue, 01 Sep 2026 10:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<html><body><h1>Pricing</h1><p>We launch a <b>new tier</b>.</p><script>alert(1)</script><img src=\"https://x.test/p.png\" onerror=\"x()\"></body></html>",
  ].join("\r\n");
  const draft = await convertFile(file("update.eml", eml), companies);
  assert.equal(draft.type, "eml");
  assert.equal(draft.title, "New pricing tier");
  assert.equal(draft.companyId, "tangelo");
  assert.equal(draft.date, "2026-09-01");
  assert.match(draft.markdown, /^# New pricing tier/);
  assert.match(draft.markdown, /We launch a new tier/);
  assert.ok(draft.labels.includes("Pricing"));
  assert.ok(draft.sourceHtml);
  assert.doesNotMatch(draft.sourceHtml!, /<script|onerror/);
});

test("a forwarded email is attributed to its original sender", async () => {
  const eml = [
    "From: Me <me@example.com>",
    "To: capture@example.com",
    "Subject: Fwd: Workiva roadmap",
    "Date: Wed, 02 Sep 2026 09:00:00 +0000",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "FYI",
    "",
    "---------- Forwarded message ---------",
    "From: Workiva News <news@workiva.com>",
    "Date: Tue, 1 Sep 2026 at 10:00",
    "Subject: Roadmap update",
    "To: me@example.com",
    "",
    "Our product roadmap now includes AI.",
  ].join("\r\n");
  const draft = await convertFile(file("fwd.eml", eml), companies);
  assert.equal(draft.sender, "news@workiva.com");
  assert.equal(draft.companyId, "workiva");
  assert.equal(draft.title, "Roadmap update");
});

test("unsupported and oversized files are refused with a reason", async () => {
  await assert.rejects(() => convertFile(file("deck.pptx", "x"), companies), FileConvertError);
  await assert.rejects(() => convertFile({ ...file("big.pdf", "x"), size: 9 * 1024 * 1024 }, companies), /8 MB/);
  await assert.rejects(() => convertFile(file("broken.pdf", "not a pdf"), companies), /Could not read/);
});
