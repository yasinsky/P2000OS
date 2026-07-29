import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const wrangler = resolve(root, "node_modules/wrangler/bin/wrangler.js");
const result = spawnSync(
  process.execPath,
  [
    wrangler,
    "d1",
    "execute",
    "site-creator-d1",
    "--local",
    "--config",
    resolve(root, "wrangler.local.jsonc"),
    "--persist-to",
    resolve(root, ".wrangler/state"),
    "--file",
    resolve(root, "scripts/remediate-competitive-intelligence.sql"),
  ],
  {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
      WRANGLER_WRITE_LOGS: "false",
    },
  },
);

if (result.error) throw result.error;
if (result.status !== 0) {
  process.stderr.write(result.stderr);
  process.stdout.write(result.stdout);
  process.exit(result.status ?? 1);
}
process.stdout.write(result.stdout);
console.log("Competitive Intelligence historical remediation is complete.");
