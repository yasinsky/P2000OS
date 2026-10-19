// Rolls ci_feedback up by source class, host, claim type, stage, provider and model and
// prints a Markdown policy-change proposal list. Read-only: it SELECTs feedback and writes
// nothing to the database or to any policy. Applying a proposal is a code change with a new
// policy version.
//
//   npm run db:ci:feedback-report                 local database
//   npm run db:ci:feedback-report -- --remote     production (read-only SELECT)
//   npm run db:ci:feedback-report -- --out report.md
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { register } from "tsx/esm/api";

const root = resolve(import.meta.dirname, "..");
const wrangler = resolve(root, "node_modules/wrangler/bin/wrangler.js");
const args = process.argv.slice(2);
const remote = args.includes("--remote");
const outIndex = args.indexOf("--out");
const out = outIndex >= 0 ? args[outIndex + 1] : null;

const query = `SELECT id, entity_type AS entityType, entity_id AS entityId, task_id AS taskId, outcome, helpful, comment,
  decision, reason, policy_versions_json AS policyVersionsJson, pattern_json AS patternJson, created_at AS createdAt
  FROM ci_feedback WHERE decision IS NOT NULL ORDER BY created_at DESC LIMIT 20000`.replace(/\s+/g, " ");

const executeArgs = remote
  ? ["p2000", "--config", resolve(root, "wrangler.jsonc"), "--remote"]
  : ["site-creator-d1", "--local", "--config", resolve(root, "wrangler.local.jsonc"), "--persist-to", resolve(root, ".wrangler/state")];

const result = spawnSync(
  process.execPath,
  [wrangler, "d1", "execute", ...executeArgs, "--command", query, "--json"],
  {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"), WRANGLER_WRITE_LOGS: "false" },
  },
);
if (result.error) throw result.error;
if (result.status !== 0) {
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
}
const responses = JSON.parse(result.stdout);
if (!responses.length || responses.some((response) => !response.success)) {
  throw new Error("Could not read ci_feedback.");
}
const parse = (value, fallback) => {
  try { return typeof value === "string" ? JSON.parse(value) : fallback; } catch { return fallback; }
};
const records = responses.flatMap((response) => response.results).map((row) => ({
  id: String(row.id),
  entityType: String(row.entityType),
  entityId: String(row.entityId),
  taskId: row.taskId ?? null,
  outcome: String(row.outcome),
  helpful: row.helpful == null ? null : Boolean(row.helpful),
  comment: row.comment ?? null,
  decision: String(row.decision),
  reason: row.reason ?? null,
  policyVersions: parse(row.policyVersionsJson, {}),
  pattern: parse(row.patternJson, {}),
  createdAt: String(row.createdAt),
}));

register();
const { aggregateFeedback, renderFeedbackReportMarkdown } = await import("../lib/competitive-intelligence/feedback-aggregation.ts");
const markdown = renderFeedbackReportMarkdown(aggregateFeedback(records));
if (out) {
  writeFileSync(resolve(process.cwd(), out), markdown);
  console.log(`Wrote ${out} (${records.length} decisions). Nothing was changed.`);
} else {
  process.stdout.write(markdown);
}
