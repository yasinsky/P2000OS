import puppeteer, {
  type Browser,
  type BrowserContext,
  type BrowserWorker,
  type HTTPRequest,
  type Page,
} from "@cloudflare/puppeteer";

export const RENDERER_GENERATION_VERSION = "safe-preview-v1";
export const RENDERER_WIDTH = 1200;
export const RENDERER_HEIGHT = 1600;
export const RENDERER_HTML_LIMIT_BYTES = 2 * 1024 * 1024;
export const RENDERER_PNG_LIMIT_BYTES = 8 * 1024 * 1024;
export const RENDER_TIMEOUT_MS = 12_000;

export type RendererEnv = {
  BROWSER: BrowserWorker;
  RENDERER_SHARED_SECRET?: string;
  RENDERER_VERSION?: string;
};

export type RendererDependencies = {
  launch: (binding: BrowserWorker) => Promise<Browser>;
  timeoutMs?: number;
};

const defaultDependencies: RendererDependencies = {
  launch: (binding) => puppeteer.launch(binding),
};

function response(message: string, status: number) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function sha256Bytes(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function secretsMatch(expected: string | undefined, provided: string | null) {
  if (!expected || !provided) return false;
  const [expectedDigest, providedDigest] = await Promise.all([
    sha256Bytes(expected),
    sha256Bytes(provided),
  ]);
  let difference = 0;
  for (let index = 0; index < expectedDigest.length; index += 1) {
    difference |= expectedDigest[index] ^ providedDigest[index];
  }
  return difference === 0;
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(bytes: Uint8Array) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer)));
}

async function readBoundedBody(request: Request) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > RENDERER_HTML_LIMIT_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > RENDERER_HTML_LIMIT_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function isExactPng(bytes: Uint8Array) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.byteLength < 24 || !signature.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13) return false;
  if (new TextDecoder().decode(bytes.subarray(12, 16)) !== "IHDR") return false;
  return view.getUint32(16, false) === RENDERER_WIDTH && view.getUint32(20, false) === RENDERER_HEIGHT;
}

async function closeSafely(resource: { close(): Promise<void> } | null) {
  if (!resource) return;
  try {
    await resource.close();
  } catch {
    // The primary render result owns the response; cleanup errors stay private.
  }
}

export function createRendererHandler(dependencies: RendererDependencies = defaultDependencies) {
  return async function fetch(request: Request, env: RendererEnv) {
    const timeoutMs = dependencies.timeoutMs ?? RENDER_TIMEOUT_MS;
    if (request.method !== "POST") return response("Method not allowed", 405);
    if (!await secretsMatch(env.RENDERER_SHARED_SECRET, request.headers.get("x-renderer-secret"))) {
      return response("Unauthorized", 401);
    }
    if (request.headers.get("content-type")?.toLowerCase() !== "text/html; charset=utf-8") {
      return response("Invalid request", 415);
    }
    if (
      request.headers.get("x-generation-version") !== RENDERER_GENERATION_VERSION
      || request.headers.get("x-preview-width") !== String(RENDERER_WIDTH)
      || request.headers.get("x-preview-height") !== String(RENDERER_HEIGHT)
      || !/^[0-9a-f]{64}$/.test(request.headers.get("x-html-sha256") ?? "")
    ) {
      return response("Invalid request", 422);
    }
    const htmlBytes = await readBoundedBody(request);
    if (!htmlBytes) return response("Request too large", 413);
    if (await sha256Hex(htmlBytes) !== request.headers.get("x-html-sha256")) {
      return response("Invalid request", 422);
    }
    let html: string;
    try {
      html = new TextDecoder("utf-8", { fatal: true }).decode(htmlBytes);
    } catch {
      return response("Invalid request", 422);
    }

    let browser: Browser | null = null;
    let context: BrowserContext | null = null;
    let page: Page | null = null;
    let blockedRequests = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let launchPromise: Promise<Browser> | null = null;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("RENDER_TIMEOUT")), timeoutMs);
      });
      launchPromise = dependencies.launch(env.BROWSER);
      browser = await Promise.race([launchPromise, timeout]);
      context = await browser.createBrowserContext();
      page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);
      await page.setViewport({
        width: RENDERER_WIDTH,
        height: RENDERER_HEIGHT,
        deviceScaleFactor: 1,
      });
      await page.setJavaScriptEnabled(false);
      await page.setCacheEnabled(false);
      await page.emulateMediaFeatures([
        { name: "prefers-color-scheme", value: "light" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ]);
      await page.setRequestInterception(true);
      page.on("request", (intercepted: HTTPRequest) => {
        blockedRequests += 1;
        void intercepted.abort("blockedbyclient").catch(() => undefined);
      });

      const png = await Promise.race([
        (async () => {
          await page!.setContent(html, { waitUntil: "domcontentloaded", timeout: timeoutMs });
          return page!.screenshot({ type: "png", fullPage: false, captureBeyondViewport: false });
        })(),
        timeout,
      ]);
      const pngBytes = png instanceof Uint8Array ? png : new Uint8Array(png);
      if (pngBytes.byteLength > RENDERER_PNG_LIMIT_BYTES) return response("Rendered image too large", 502);
      if (!isExactPng(pngBytes)) return response("Invalid rendered image", 502);
      const rendererVersion = env.RENDERER_VERSION?.trim() ?? "";
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(rendererVersion)) return response("Renderer unavailable", 503);
      return new Response(pngBytes.slice().buffer, {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(pngBytes.byteLength),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "x-renderer-version": rendererVersion,
          "x-renderer-blocked-requests": String(blockedRequests),
          "x-renderer-network-requests-allowed": "0",
        },
      });
    } catch (error) {
      if (launchPromise && !browser) {
        void launchPromise.then((lateBrowser) => closeSafely(lateBrowser)).catch(() => undefined);
      }
      return response(error instanceof Error && error.message === "RENDER_TIMEOUT" ? "Render timed out" : "Renderer unavailable", 503);
    } finally {
      if (timer) clearTimeout(timer);
      await closeSafely(page);
      await closeSafely(context);
      await closeSafely(browser);
    }
  };
}

const handler = createRendererHandler();
const rendererWorker = { fetch: handler };

export default rendererWorker;
