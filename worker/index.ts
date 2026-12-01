/** Cloudflare Worker entry point for the vinext-starter template. */
import { loadWorkspaceKeys } from "../lib/credentials/runtime";
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { getCompetitiveIntelligenceService } from "../lib/competitive-intelligence/service";
import { authenticateAtWorkerBoundary } from "../lib/auth/cloudflare-access-boundary";
import { handleSlackWebhook, isSlackWebhookPath, type SlackEnv } from "../lib/slack/handler";
import {
  WorkspaceAccessError,
  isAdminOnlyPath,
  listWorkspaces,
  resolveWorkspace,
  runInWorkspace,
  setRuntimeEnvironment,
  type WorkspaceEnv,
} from "../lib/workspace/context";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  ADMIN_EMAILS?: string;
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

async function handleRequest(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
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
}

function masterKeyOf(env: Env) {
  const value = (env as unknown as Record<string, unknown>).CREDENTIALS_MASTER_KEY;
  return typeof value === "string" && value.trim().length >= 32 ? value : undefined;
}

/** Cron work for one workspace; each job runs against that workspace's database. */
async function runDailyJobs(workspaceId: string): Promise<void> {
  const label = (event: string) => (workspaceId === "admin" ? event : `${event}:${workspaceId}`);
  await Promise.allSettled([
    getCompetitiveIntelligenceService().scanDueRegulators().then(
      (results) => console.log(JSON.stringify({ event: label("regulator_scan_cron"), regulators: results.length, results })),
      (error) => console.error("regulator_scan_cron failed", workspaceId, error instanceof Error ? error.message : error),
    ),
    import("../lib/competitive-intelligence/doc-discovery/server").then((module) => module.expireStaleHypotheses()).then(
      (result) => console.log(JSON.stringify({ event: label("doc_hypothesis_expiry_cron"), ...result })),
      (error) => console.error("doc_hypothesis_expiry_cron failed", workspaceId, error instanceof Error ? error.message : error),
    ),
    import("../lib/competitive-intelligence/discovery/maintenance-wiring").then((module) => module.runDiscoveryMaintenance()).then(
      (result) => console.log(JSON.stringify({ event: label("discovery_maintenance_cron"), ...result })),
      (error) => console.error("discovery_maintenance_cron failed", workspaceId, error instanceof Error ? error.message : error),
    ),
    import("../lib/competitive-intelligence/auto-filing-server").then((module) => module.runDailyWork()).then(
      (result) => console.log(JSON.stringify({ event: label("auto_filing_cron"), ...result })),
      (error) => console.error("auto_filing_cron failed", workspaceId, error instanceof Error ? error.message : error),
    ),
  ]);
}

/** Keep the whole app out of search indexes. Crawling stays allowed so crawlers can see this header. */
function withNoindex(response: Response): Response {
  // Copy so immutable responses (redirects, fetched assets) accept the header; the body stays streamed.
  const next = new Response(response.body, response);
  next.headers.set("X-Robots-Tag", "noindex, nofollow");
  return next;
}

async function handleFetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    setRuntimeEnvironment(env as unknown as WorkspaceEnv);
    const url = new URL(request.url);

    // Slack cannot sign in through Access. Its two webhook paths are let in on Slack's request
    // signature alone (checked inside), and reach nothing else in the app.
    if (isSlackWebhookPath(url.pathname)) {
      return handleSlackWebhook(request, env as unknown as SlackEnv, (promise) => ctx.waitUntil(promise));
    }

    const access = await authenticateAtWorkerBoundary(request, env);
    if (access.failure) return access.failure;

    // Everything below runs in the signed-in person's workspace (their database and files).
    const email = access.principal?.kind === "user" ? access.principal.verifiedEmail : null;
    let workspace;
    try {
      workspace = await resolveWorkspace(env as unknown as WorkspaceEnv, email);
    } catch (error) {
      if (error instanceof WorkspaceAccessError) {
        return Response.json({ error: error.code }, { status: error.status, headers: { "Cache-Control": "no-store" } });
      }
      throw error;
    }
    if (workspace.role !== "admin" && isAdminOnlyPath(url.pathname)) {
      return Response.json({ error: "ADMIN_ONLY" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    await loadWorkspaceKeys(workspace, masterKeyOf(env));
    return runInWorkspace(workspace, () => handleRequest(request, env, ctx, url));
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return withNoindex(await handleFetch(request, env, ctx));
  },

  /** Cron Trigger (wrangler.jsonc triggers.crons): background scans for regulators that are due. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    setRuntimeEnvironment(env as unknown as WorkspaceEnv);
    ctx.waitUntil(
      listWorkspaces(env as unknown as WorkspaceEnv).then((workspaces) =>
        Promise.all(workspaces.map(async (workspace) => {
          await loadWorkspaceKeys(workspace, masterKeyOf(env));
          return runInWorkspace(workspace, () => runDailyJobs(workspace.id));
        })),
      ),
    );
  },
};

export default worker;
