import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Execute the actual server module while substituting its runtime I/O boundary.
// Unstubbed imports load normally, so unexpected dependencies fail the test.
export function loadServerModule<T>(path: string, stubs: Record<string, unknown> = {}, globals: Record<string, unknown> = {}): T {
  const exports = {};
  const require = createRequire(resolve(path));
  runInNewContext(ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, {
    exports, console, URL, URLSearchParams, Date, Error, Request, Response, crypto, TextEncoder, ...globals,
    require: (id: string) => {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      // Modules read their database through the workspace layer; a test that stubs
      // `cloudflare:workers` gets a single admin workspace over that stubbed env.
      const runtime = stubs["cloudflare:workers"] as { env?: { DB?: unknown; FILES?: unknown } } | undefined;
      if (/workspace\/server$/.test(id) && runtime?.env) return workspaceStub(runtime.env);
      return require(id);
    },
  }, { filename: path });
  return exports as T;
}

export function loadCiService() {
  return loadServerModule<typeof import("../../lib/competitive-intelligence/service")>(
    "lib/competitive-intelligence/service.ts",
    {
      "./repository": {},
      "./analysis": {},
      "./profile-scan": {},
      "./profile-proposal": {},
      "../ai-routing/service": {},
    },
  ).CompetitiveIntelligenceService;
}

function workspaceStub(env: { DB?: unknown; FILES?: unknown }) {
  const workspace = { id: "admin", role: "admin", email: null, db: env.DB, files: env.FILES ?? null, filesPrefix: "" };
  return {
    workspaceDb: () => env.DB,
    currentWorkspace: () => workspace,
    isAdmin: () => true,
    perWorkspace: <T>(cache: Map<string, T>, create: () => T) => {
      if (!cache.has("admin")) cache.set("admin", create());
      return cache.get("admin") as T;
    },
  };
}
