import { readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

// Read the ledger instead of parsing Wrangler's human-readable table output.
const output = execFileSync(process.execPath, [
  "node_modules/wrangler/bin/wrangler.js", "d1", "execute", "p2000",
  "--config", "wrangler.jsonc", "--remote", "--json",
  "--command", "SELECT name FROM d1_migrations",
], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const responses = JSON.parse(output);
if (!responses.length || responses.some((response) => !response.success)) {
  throw new Error("Could not verify production migration ledger; deployment stopped.");
}
const applied = new Set(responses.flatMap((response) => response.results.map((row) => row.name)));
const pending = readdirSync("drizzle").filter((name) => name.endsWith(".sql") && !applied.has(name));
if (pending.length) {
  throw new Error(`Production migrations pending: ${pending.join(", ")}. Review and apply them before deploying.`);
}
console.log("Production D1 migrations are current.");
