import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Execute the actual server module while substituting its runtime I/O boundary.
// Unstubbed imports load normally, so unexpected dependencies fail the test.
export function loadServerModule<T>(path: string, stubs: Record<string, unknown> = {}): T {
  const exports = {};
  const require = createRequire(resolve(path));
  runInNewContext(ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, {
    exports, console, URL, URLSearchParams, Date, Error, Request, Response, crypto, TextEncoder,
    require: (id: string) => Object.hasOwn(stubs, id) ? stubs[id] : require(id),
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
