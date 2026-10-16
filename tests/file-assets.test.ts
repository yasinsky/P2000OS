import assert from "node:assert/strict";
import test from "node:test";
import { downloadName, parseAsset } from "../lib/file-asset-keys";
import { loadServerModule } from "./helpers/server-module";

type Assets = typeof import("../lib/file-assets");

function load(files?: unknown) {
  return loadServerModule<Assets>("lib/file-assets.ts", { "cloudflare:workers": { env: { FILES: files } } });
}

function fakeBucket() {
  const objects = new Map<string, ArrayBuffer>();
  return {
    objects,
    async put(key: string, value: ArrayBuffer) { objects.set(key, value); },
    async get(key: string) { const value = objects.get(key); return value ? { body: null, size: value.byteLength } : null; },
    async delete(key: string) { objects.delete(key); },
  };
}

test("originals are stored once per content and read back by key", async () => {
  const bucket = fakeBucket();
  const assets = load(bucket);
  const bytes = new TextEncoder().encode("%PDF-1.7 sample").buffer;
  const first = await assets.storeOriginal(bytes, "pdf", "Report.pdf");
  const second = await assets.storeOriginal(bytes, "pdf", "Copy of Report.pdf");
  assert.match(first!.key, /^files\/[0-9a-f]{64}\.pdf$/);
  assert.equal(first!.key, second!.key);
  assert.equal(bucket.objects.size, 1);
  assert.equal(first!.contentType, "application/pdf");
  assert.ok(await assets.readOriginal(first!.key));
  await assets.deleteOriginal(first!.key);
  assert.equal(bucket.objects.size, 0);
});

test("without a bucket or for unknown types nothing is stored", async () => {
  const bytes = new TextEncoder().encode("x").buffer;
  assert.equal(await load(undefined).storeOriginal(bytes, "pdf", "a.pdf"), null);
  assert.equal(await load(fakeBucket()).storeOriginal(bytes, "exe", "a.exe"), null);
});

test("a client-supplied asset pointer must name an object this app wrote", () => {
  const key = `files/${"a".repeat(64)}.pdf`;
  assert.equal(parseAsset({ key, size: 10, contentType: "text/html", name: "a.pdf" })!.contentType, "application/pdf");
  for (const bad of ["../secrets", `files/${"a".repeat(64)}.html`, "files/abc.pdf", null, 5]) {
    assert.equal(parseAsset({ key: bad, size: 1, name: "x" }), null);
  }
});

test("download names cannot break out of the header", () => {
  const name = downloadName('Q3 "plan"\r\nSet-Cookie: x.pdf', "pdf");
  assert.ok(!/[\r\n"]/.test(name.ascii));
  assert.ok(!/[\r\n]/.test(decodeURIComponent(name.encoded)));
});
