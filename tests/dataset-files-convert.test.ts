import assert from "node:assert/strict";
import test from "node:test";
import { fileTypeOf, pdfMarkdown, stripPageFurniture } from "../lib/dataset-files";
import { FileConvertError, convertFile } from "../lib/dataset-files-convert";
import { splitStatements } from "../lib/statements";
import { makePdf } from "./helpers/make-pdf";
import { makePptx, makeZip } from "./helpers/make-zip";

const companies = [{ id: "tangelo", name: "Tangelo", websiteUrl: null }];
const file = (name: string, bytes: Uint8Array) => ({ name, size: bytes.length, lastModified: Date.UTC(2026, 8, 1), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });

test(".pptx is accepted, legacy .ppt is not and says why", async () => {
  assert.equal(fileTypeOf("Deck.PPTX"), "pptx");
  assert.equal(fileTypeOf("old.ppt"), null);
  await assert.rejects(() => convertFile(file("old.ppt", new Uint8Array(4)), companies), /\.pptx/);
});

test("a .pptx becomes Markdown per slide, in deck order, with notes and bullets", async () => {
  const bytes = makePptx([
    { title: "Tangelo Annual Reporting", text: ["Practical guide 2026"] },
    { title: "Why it matters", bullets: ["Faster close", ">Fewer errors"], notes: "Mention the pricing tier here." },
    { text: ["Closing remarks"] },
  ], { title: "" });
  const draft = await convertFile(file("deck.pptx", bytes), companies);
  assert.equal(draft.type, "pptx");
  assert.equal(draft.textReady, true);
  assert.equal(draft.pages, 3);
  assert.equal(draft.title, "Tangelo Annual Reporting");
  assert.equal(draft.companyId, "tangelo");
  assert.ok(draft.labels.includes("Pricing"));
  assert.match(draft.markdown, /^# Tangelo Annual Reporting\n\n## Slide 1\n\n### Tangelo Annual Reporting\n\nPractical guide 2026\n\n## Slide 2\n\n### Why it matters\n\n- Faster close\n {2}- Fewer errors\n\n\*\*Speaker notes\*\*\n\nMention the pricing tier here\.\n\n## Slide 3\n\nClosing remarks$/);
  assert.doesNotMatch(draft.markdown, /\b7\b/); // slide-number placeholder is dropped
});

test("the deck's own title property wins and entities are decoded", async () => {
  const draft = await convertFile(file("x.pptx", makePptx([{ title: "R&amp;D plan" }], { title: "Board &amp; Co" })), companies);
  assert.equal(draft.title, "Board & Co");
  assert.match(draft.markdown, /### R&D plan/);
});

test("source-only PDF and deck retain conversion output without claiming readable body text", async () => {
  const pdf = await convertFile(file("scan.pdf", makePdf([[]])), companies);
  assert.equal(pdf.textReady, false);
  assert.match(pdf.markdown, /no extractable text/i);
  const deck = await convertFile(file("empty.pptx", makePptx([{ text: [] }])), companies);
  assert.equal(deck.textReady, false);
  assert.ok(deck.markdown);
});

test("zip problems fail with the existing error type", async () => {
  await assert.rejects(() => convertFile(file("bad.pptx", new TextEncoder().encode("not a zip")), companies), (error) => error instanceof FileConvertError && /Could not read/.test(error.message));
  await assert.rejects(() => convertFile(file("empty.pptx", makeZip({ "a.txt": "x" })), companies), /not a PowerPoint/);
});

test("a zip bomb is stopped while unpacking", async () => {
  const bomb = makeZip({ "ppt/presentation.xml": "<p:presentation/>", "ppt/slides/slide1.xml": "a".repeat(9 * 1024 * 1024) });
  assert.ok(bomb.length < 1024 * 1024);
  await assert.rejects(() => convertFile(file("bomb.pptx", bomb), companies), /too large when unpacked/);
});

const header = "Putting an End to Annual Reporting Frustrations - Practical Guide";

test("running headers, footers and page markers are stripped from a real PDF", async () => {
  const pdf = makePdf([0, 1, 2].map((i) => [`Page ${i + 1}`, header, ["Tangelo helps finance teams close the books faster.", "Automation removes manual spreadsheet work from reporting.", "Audit trails make every number easy to defend."][i], ["Closing takes days.", "Reviews take hours.", "Sign-off takes minutes."][i], `Tangelo Software | ${i + 1}`]));
  const draft = await convertFile(file("guide.pdf", pdf), companies);
  assert.equal(draft.pages, 3);
  assert.doesNotMatch(draft.markdown, /Putting an End|Page \d(?!\n)|Software \|/);
  assert.match(draft.markdown, /## Page 2\n\nAutomation removes manual spreadsheet work from reporting\.\nReviews take hours\./);
});

test("headers glued onto the first line are removed, content is kept", () => {
  const pages = [1, 2, 3, 4].map((n) => `Page ${n}${header} ${["Teams","Reports","Finance","Audit"][n - 1]} explain how teams cut manual work in reporting.\nSecond line ${"abcd"[n - 1]}.`);
  const [first] = stripPageFurniture(pages);
  assert.equal(first, "Teams explain how teams cut manual work in reporting.\nSecond line a.");
  assert.doesNotMatch(pdfMarkdown("Guide", pages), /Putting an End/);
});

test("nothing is stripped from short or unrelated pages", () => {
  const pages = ["Alpha beta gamma delta.", "Completely different text here."];
  assert.deepEqual(stripPageFurniture(pages), pages);
  assert.deepEqual(stripPageFurniture(["Page 1\nOnly page"]), ["Only page"]);
});

test("statements ignore a leading page marker", () => {
  const [statement] = splitStatements("Page 1Teams that automate reporting close their books two days faster.");
  assert.equal(statement, "Teams that automate reporting close their books two days faster.");
});
