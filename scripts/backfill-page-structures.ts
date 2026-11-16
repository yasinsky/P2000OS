/**
 * Backfills derived page structure (migration 0047) for evidence already stored in the LOCAL
 * development database. Production runs the same code through the admin route instead, because
 * the app reaches D1 through its Worker binding and workspace routing:
 *
 *   POST /api/v1/competitive-intelligence/page-structure/backfill   { "limit": 10, "cursor": "<nextCursor>" }
 *   GET  /api/v1/competitive-intelligence/page-structure/backfill   -> { "pending": n }
 *
 * Usage:
 *   npx tsx scripts/backfill-page-structures.ts --dry-run   # parse and count, write nothing
 *   npx tsx scripts/backfill-page-structures.ts             # write
 */
import { resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import { backfillPageStructures, pendingPageStructureCount } from "../lib/competitive-intelligence/page-structure-backfill";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const root = resolve(import.meta.dirname, "..");
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: resolve(root, "wrangler.local.jsonc"),
    persist: { path: resolve(root, ".wrangler/state") },
  });
  try {
    const db = proxy.env.DB;
    const pending = await pendingPageStructureCount(db);
    if (pending === null) throw new Error("Migration 0047 is not applied to the local database.");
    console.log(`${pending} evidence rows without page structure${dryRun ? " (dry run: nothing will be written)" : ""}.`);
    let cursor: string | null = null;
    const total = { examined: 0, recorded: 0, empty: 0, failed: 0 };
    for (;;) {
      const batch: Awaited<ReturnType<typeof backfillPageStructures>> = await backfillPageStructures(db, { limit: 25, cursor, dryRun });
      total.examined += batch.examined;
      total.recorded += batch.recorded;
      total.empty += batch.empty;
      total.failed += batch.failed.length;
      for (const failure of batch.failed) console.warn(`failed ${failure.evidenceId}: ${failure.reason}`);
      console.log(`examined ${total.examined}, recorded ${total.recorded}, empty ${total.empty}, failed ${total.failed}`);
      cursor = batch.nextCursor;
      if (batch.done) break;
    }
  } finally {
    await proxy.dispose();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
