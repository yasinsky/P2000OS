/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { getCompetitiveIntelligenceService } from "../lib/competitive-intelligence/service";
import { validateAccessAtWorkerBoundary } from "../lib/auth/cloudflare-access-boundary";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  APP_BASE_URL?: string;
  POLICY_AUD: string;
  TEAM_DOMAIN: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ScheduledController {
  scheduledTime: number;
  cron: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    const accessFailure = await validateAccessAtWorkerBoundary(request, env);
    if (accessFailure) return accessFailure;

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },

  /** Cron Trigger (wrangler.jsonc triggers.crons): background scans for regulators that are due. */
  async scheduled(_controller: ScheduledController, _env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      getCompetitiveIntelligenceService().scanDueRegulators().then(
        (results) => console.log(JSON.stringify({ event: "regulator_scan_cron", regulators: results.length, results })),
        (error) => console.error("regulator_scan_cron failed", error instanceof Error ? error.message : error),
      ),
    );
    ctx.waitUntil(
      import("../lib/competitive-intelligence/doc-discovery/server").then((module) => module.expireStaleHypotheses()).then(
        (result) => console.log(JSON.stringify({ event: "doc_hypothesis_expiry_cron", ...result })),
        (error) => console.error("doc_hypothesis_expiry_cron failed", error instanceof Error ? error.message : error),
      ),
    );
    ctx.waitUntil(
      import("../lib/competitive-intelligence/auto-filing-server").then((module) => module.runAutoFiling()).then(
        (result) => console.log(JSON.stringify({ event: "auto_filing_cron", ...result })),
        (error) => console.error("auto_filing_cron failed", error instanceof Error ? error.message : error),
      ),
    );
  },
};

export default worker;
