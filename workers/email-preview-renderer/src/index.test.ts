import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { Browser, BrowserWorker, HTTPRequest } from "@cloudflare/puppeteer";
import {
  createRendererHandler,
  RENDERER_GENERATION_VERSION,
  RENDERER_HEIGHT,
  RENDERER_HTML_LIMIT_BYTES,
  RENDERER_WIDTH,
  type RendererEnv,
} from "./index";

const SECRET = "renderer-test-secret";

function pngHeader() {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes.set([73, 72, 68, 82], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  view.setUint32(16, RENDERER_WIDTH, false);
  view.setUint32(20, RENDERER_HEIGHT, false);
  return bytes;
}

function request(html = "<!doctype html><html><body>Safe</body></html>", overrides: Record<string, string> = {}) {
  const checksum = createHash("sha256").update(html).digest("hex");
  return new Request("https://renderer.invalid/", {
    method: "POST",
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-renderer-secret": SECRET,
      "x-generation-version": RENDERER_GENERATION_VERSION,
      "x-html-sha256": checksum,
      "x-preview-width": String(RENDERER_WIDTH),
      "x-preview-height": String(RENDERER_HEIGHT),
      ...overrides,
    },
    body: html,
  });
}

function fakeRenderer() {
  const calls: string[] = [];
  let requestListener: ((request: HTTPRequest) => void) | undefined;
  const intercepted = {
    abort: async () => { calls.push("request.abort"); },
  } as unknown as HTTPRequest;
  const page = {
    setDefaultTimeout: (value: number) => { calls.push(`timeout:${value}`); },
    setViewport: async (value: { width: number; height: number; deviceScaleFactor: number }) => { calls.push(`viewport:${value.width}x${value.height}@${value.deviceScaleFactor}`); },
    setJavaScriptEnabled: async (value: boolean) => { calls.push(`javascript:${value}`); },
    setCacheEnabled: async (value: boolean) => { calls.push(`cache:${value}`); },
    emulateMediaFeatures: async () => { calls.push("media:deterministic"); },
    setRequestInterception: async (value: boolean) => { calls.push(`interception:${value}`); },
    on: (event: string, listener: (request: HTTPRequest) => void) => { if (event === "request") requestListener = listener; },
    setContent: async (html: string) => {
      calls.push("setContent");
      if (html.includes("tracker.invalid")) requestListener?.(intercepted);
    },
    screenshot: async (options: { type: string; fullPage: boolean; captureBeyondViewport: boolean }) => {
      calls.push(`screenshot:${options.type}:${options.fullPage}:${options.captureBeyondViewport}`);
      return pngHeader();
    },
    close: async () => { calls.push("page.close"); },
  };
  const context = {
    newPage: async () => { calls.push("context.newPage"); return page; },
    close: async () => { calls.push("context.close"); },
  };
  const browser = {
    createBrowserContext: async () => { calls.push("browser.createBrowserContext"); return context; },
    close: async () => { calls.push("browser.close"); },
  } as unknown as Browser;
  const handler = createRendererHandler({
    launch: async () => { calls.push("launch"); return browser; },
  });
  const env = {
    BROWSER: { fetch } as BrowserWorker,
    RENDERER_SHARED_SECRET: SECRET,
    RENDERER_VERSION: "renderer-test-v1",
  } satisfies RendererEnv;
  return { calls, handler, env };
}

test("renderer returns the same minimal unauthorized response for missing and wrong credentials", async () => {
  const { handler, env } = fakeRenderer();
  const missing = await handler(request(undefined, { "x-renderer-secret": "" }), env);
  const wrong = await handler(request(undefined, { "x-renderer-secret": "wrong" }), env);
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(await missing.text(), await wrong.text());
});

test("renderer validates method, content type, version, dimensions, checksum, and body limit before launch", async () => {
  const { calls, handler, env } = fakeRenderer();
  const method = await handler(new Request("https://renderer.invalid/"), env);
  const contentType = await handler(request(undefined, { "content-type": "application/json" }), env);
  const version = await handler(request(undefined, { "x-generation-version": "future" }), env);
  const dimensions = await handler(request(undefined, { "x-preview-width": "800" }), env);
  const checksum = await handler(request(undefined, { "x-html-sha256": "0".repeat(64) }), env);
  const tooLarge = await handler(request("x", { "content-length": String(RENDERER_HTML_LIMIT_BYTES + 1) }), env);
  assert.deepEqual([method.status, contentType.status, version.status, dimensions.status, checksum.status, tooLarge.status], [405, 415, 422, 422, 422, 413]);
  assert.deepEqual(calls, []);
});

test("renderer rejects invalid UTF-8 before launch and bounds total browser time", async () => {
  const { calls, handler, env } = fakeRenderer();
  const invalidBytes = new Uint8Array([0xc3, 0x28]);
  const invalidUtf8 = new Request("https://renderer.invalid/", {
    method: "POST",
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-renderer-secret": SECRET,
      "x-generation-version": RENDERER_GENERATION_VERSION,
      "x-html-sha256": createHash("sha256").update(invalidBytes).digest("hex"),
      "x-preview-width": String(RENDERER_WIDTH),
      "x-preview-height": String(RENDERER_HEIGHT),
    },
    body: invalidBytes.slice().buffer,
  });
  assert.equal((await handler(invalidUtf8, env)).status, 422);
  assert.deepEqual(calls, []);

  const timeoutHandler = createRendererHandler({
    launch: () => new Promise<Browser>(() => undefined),
    timeoutMs: 5,
  });
  assert.equal((await timeoutHandler(request(), env)).status, 503);
});

test("renderer uses a fresh isolated context, disables active state, blocks all requests, and captures fixed viewport only", async () => {
  const { calls, handler, env } = fakeRenderer();
  const response = await handler(request('<!doctype html><html><body><img src="https://tracker.invalid/pixel"></body></html>'), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("x-renderer-network-requests-allowed"), "0");
  assert.equal(response.headers.get("x-renderer-blocked-requests"), "1");
  assert.ok(calls.includes("browser.createBrowserContext"));
  assert.ok(calls.includes("javascript:false"));
  assert.ok(calls.includes("cache:false"));
  assert.ok(calls.includes("interception:true"));
  assert.ok(calls.includes("viewport:1200x1600@1"));
  assert.ok(calls.includes("screenshot:png:false:false"));
  assert.ok(calls.indexOf("page.close") < calls.indexOf("context.close"));
  assert.ok(calls.indexOf("context.close") < calls.indexOf("browser.close"));
});

test("live Browser Run integration blocks a deliberate remote canary", {
  skip: !process.env.EMAIL_PREVIEW_RENDERER_INTEGRATION_URL || !process.env.EI_PREVIEW_RENDERER_SECRET,
}, async () => {
  const html = '<!doctype html><html><body><img src="https://phase4-canary.invalid/tracker.png">Canary</body></html>';
  const response = await fetch(process.env.EMAIL_PREVIEW_RENDERER_INTEGRATION_URL!, {
    method: "POST",
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-renderer-secret": process.env.EI_PREVIEW_RENDERER_SECRET!,
      "x-generation-version": RENDERER_GENERATION_VERSION,
      "x-html-sha256": createHash("sha256").update(html).digest("hex"),
      "x-preview-width": String(RENDERER_WIDTH),
      "x-preview-height": String(RENDERER_HEIGHT),
    },
    body: html,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-renderer-network-requests-allowed"), "0");
  assert.ok(Number(response.headers.get("x-renderer-blocked-requests")) >= 1);
});
