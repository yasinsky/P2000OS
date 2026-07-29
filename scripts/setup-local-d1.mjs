import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const wrangler = resolve(root, "node_modules/wrangler/bin/wrangler.js");
const config = resolve(root, "wrangler.local.jsonc");
const database = "site-creator-d1";
const files = [
  resolve(root, "drizzle/0000_glossy_juggernaut.sql"),
  resolve(root, "drizzle/0002_ai_reasoning_router.sql"),
  resolve(root, "drizzle/0004_competitive_intelligence.sql"),
  resolve(root, "drizzle/0005_company_profile_enrichment.sql"),
  resolve(root, "db/seed.sql"),
];

for (const file of files) {
  const result = spawnSync(
    process.execPath,
    [
      wrangler,
      "d1",
      "execute",
      database,
      "--local",
      "--config",
      config,
      "--persist-to",
      resolve(root, ".wrangler/state"),
      "--file",
      file,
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
}

console.log("Local D1 schema and Cost Lab reference data are ready.");
