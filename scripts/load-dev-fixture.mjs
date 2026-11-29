import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// Loads db/dev-fixture.sql into the local dev database (run once after `npm run dev` has set it up).
const root = resolve(import.meta.dirname, "..");
const result = spawnSync(process.execPath, [
  resolve(root, "node_modules/wrangler/bin/wrangler.js"), "d1", "execute", "site-creator-d1", "--local",
  "--config", resolve(root, "wrangler.local.jsonc"), "--persist-to", resolve(root, ".wrangler/state"),
  "--file", resolve(root, "db/dev-fixture.sql"),
], { cwd: root, stdio: "inherit", env: { ...process.env, WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"), WRANGLER_WRITE_LOGS: "false" } });
process.exit(result.status ?? 1);
