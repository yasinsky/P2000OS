/**
 * Backfills language and geo affinities (migration 0060) for evidence and signals already stored
 * in the LOCAL development database. Production runs the same code through the admin route:
 *
 *   POST /api/v1/competitive-intelligence/geo/backfill   { "subject": "evidence", "limit": 10, "cursor": "<nextCursor>" }
 *   GET  /api/v1/competitive-intelligence/geo/backfill   -> { "evidence": n, "signal": n }
 *
 * Evidence runs before signals, because signals inherit what their evidence pages carry.
 * Usage:
 *   npx tsx scripts/backfill-geo.ts --dry-run   # count only, write nothing
 *   npx tsx scripts/backfill-geo.ts             # write
 */
import { resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import { backfillGeo, pendingGeoCount, type GeoBackfillSubject } from "../lib/competitive-intelligence/geo-backfill";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const root = resolve(import.meta.dirname, "..");
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: resolve(root, "wrangler.local.jsonc"),
    persist: { path: resolve(root, ".wrangler/state") },
  });
  try {
    const db = proxy.env.DB;
    for (const subject of ["evidence", "signal"] as GeoBackfillSubject[]) {
      const pending = await pendingGeoCount(db, subject);
      if (pending === null) throw new Error("Migration 0060 is not applied to the local database.");
      console.log(`${pending} ${subject} rows without a geo pass${dryRun ? " (dry run: nothing will be written)" : ""}.`);
      let cursor: string | null = null;
      const total = { examined: 0, recorded: 0, failed: 0 };
      for (;;) {
        const batch: Awaited<ReturnType<typeof backfillGeo>> = await backfillGeo(db, { subject, limit: 25, cursor, dryRun });
        total.examined += batch.examined;
        total.recorded += batch.recorded;
        total.failed += batch.failed.length;
        for (const failure of batch.failed) console.warn(`failed ${failure.subjectId}: ${failure.reason}`);
        console.log(`${subject}: examined ${total.examined}, recorded ${total.recorded}, failed ${total.failed}`);
        cursor = batch.nextCursor;
        if (batch.done) break;
      }
    }
  } finally {
    await proxy.dispose();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
