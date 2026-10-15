import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import {
  AUTOMATIC_FALLBACK_DAYS, automaticIntervalDays, describeCadence, isScanDue, nextCronRunAfter, nextScheduledScanRun, scanIntervalDays,
} from "../lib/regulator-schedule";
import { loadCiService, loadServerModule } from "./helpers/server-module";

const day = (n: number) => new Date(Date.UTC(2026, 8, n)).toISOString();

test("Automatic uses the median gap between update days, clamped to 1-14 days", () => {
  assert.equal(automaticIntervalDays([day(1), day(4), day(7), day(10)]), 3);
  assert.equal(automaticIntervalDays([day(1), day(2), day(3)]), 1);
  assert.equal(automaticIntervalDays([day(1), day(1), day(1)]), null, "same-day updates are one date, not a rhythm");
  assert.equal(automaticIntervalDays([day(1), day(2), day(26)]), 13, "median of 1 and 24 is 12.5");
  assert.equal(automaticIntervalDays([day(1), day(21), day(41)]), 14, "clamped to two weeks");
  assert.equal(automaticIntervalDays([day(1), day(8)]), null, "two dates are not enough history");
  assert.equal(automaticIntervalDays(["not a date", day(1), day(5)]), null);
});

test("intervals per cadence; Automatic falls back to weekly and says so", () => {
  assert.equal(scanIntervalDays("off"), null);
  assert.equal(scanIntervalDays("daily"), 1);
  assert.equal(scanIntervalDays("weekly"), 7);
  assert.equal(scanIntervalDays("automatic", []), AUTOMATIC_FALLBACK_DAYS);
  assert.equal(scanIntervalDays("automatic", [day(1), day(3), day(5)]), 2);
  assert.match(describeCadence("automatic", [day(1)]), /weekly until 3 updates/);
  assert.equal(describeCadence("automatic", [day(1), day(3), day(5)]), "Automatic (every 2 days)");
  assert.equal(describeCadence("daily"), "Every day");
});

test("due-ness: off never, never-scanned always, otherwise after the interval (1h cron tolerance)", () => {
  const now = new Date(day(10));
  assert.equal(isScanDue("off", null, now), false);
  assert.equal(isScanDue("daily", null, now), true);
  assert.equal(isScanDue("daily", day(9), now), true, "exactly a day ago");
  assert.equal(isScanDue("daily", new Date(now.getTime() - 23.5 * 3_600_000).toISOString(), now), true, "cron landed 30 minutes early");
  assert.equal(isScanDue("daily", new Date(now.getTime() - 12 * 3_600_000).toISOString(), now), false);
  assert.equal(isScanDue("weekly", day(5), now), false);
  assert.equal(isScanDue("weekly", day(3), now), true);
  assert.equal(isScanDue("automatic", day(7), now, [day(1), day(3), day(5)]), true, "2-day rhythm, last run 3 days ago");
  assert.equal(isScanDue("automatic", day(9), now, [day(1), day(3), day(5)]), false);
});

test("the next scan is shown as an actual cron run (05:00 UTC), never a made-up time", () => {
  assert.equal(nextCronRunAfter(new Date("2026-09-10T04:00:00Z")).toISOString(), "2026-09-10T05:00:00.000Z");
  assert.equal(nextCronRunAfter(new Date("2026-09-10T05:00:00Z")).toISOString(), "2026-09-11T05:00:00.000Z");
  const now = new Date("2026-09-10T12:00:00Z");
  assert.equal(nextScheduledScanRun("off", null, now), null);
  assert.equal(nextScheduledScanRun("daily", null, now)?.toISOString(), "2026-09-11T05:00:00.000Z");
  assert.equal(nextScheduledScanRun("weekly", "2026-09-08T05:00:00Z", now)?.toISOString(), "2026-09-15T05:00:00.000Z");
});

// Results come from a vm context, so compare by value rather than by array identity.
const same = (actual: unknown, expected: unknown, message?: string) => assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);

async function openRepository() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  return { mf, db, repository: new D1CompetitiveIntelligenceRepository(db as unknown as D1Database) };
}

test("scheduled scans: only active regulators that are due, recorded per run; archive/restore keeps settings", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    const run = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
    for (const [id, category] of [["eda", "industry_governance"], ["ffs", "industry_governance"], ["off", "industry_governance"], ["rival", "competitor"]]) {
      await run("INSERT INTO ci_companies (id, name, slug, category) VALUES (?, ?, ?, ?)", id, id.toUpperCase(), id, category);
      await run(`INSERT INTO ci_sources (id, company_id, source_type, label, url, canonical_url, enabled, cadence_hours, latest_status, created_at, updated_at)
        VALUES (?, ?, 'website', 'Site', 'https://example.com', 'https://example.com', 1, 24, 'idle', '2026-09-01', '2026-09-01')`, `s-${id}`, id);
    }
    const now = "2026-10-15T05:00:00.000Z";
    await repository.saveRegulatorSettings("eda", { shortCode: "EDA", jurisdiction: "EU", scanCadence: "daily" }, now);
    await repository.saveRegulatorSettings("ffs", { shortCode: null, jurisdiction: null, scanCadence: "weekly" }, now);
    await repository.recordScheduledRun("ffs", "2026-10-13T05:00:00.000Z", "1 checked");
    await repository.saveRegulatorSettings("rival", { shortCode: null, jurisdiction: null, scanCadence: "daily" }, now);
    assert.equal((await repository.listRegulatorSettings()).get("ffs")?.lastScheduledRunSummary, "1 checked", "saving settings keeps the scheduler's record");

    const Service = loadCiService();
    const service = new Service({ repository: repository as never, now: () => new Date(now) });
    const scanned: string[] = [];
    (service as unknown as { scanSource: (id: string) => Promise<unknown> }).scanSource = async (id) => {
      scanned.push(id);
      if (id === "s-eda") return { status: "captured" };
      throw new Error("boom");
    };

    same((await service.scanDueRegulators()).map((r) => r.companyId), ["eda"], "weekly ran 2 days ago, Off has no cadence, competitors are not regulators");
    same(scanned, ["s-eda"]);
    const settings = await repository.listRegulatorSettings();
    assert.equal(settings.get("eda")?.lastScheduledRunAt, now);
    assert.equal(settings.get("eda")?.lastScheduledRunSummary, "1 checked, 1 new, 0 failed");
    assert.equal(settings.get("off"), undefined);

    same(await service.scanDueRegulators(), [], "just ran, so nothing is due");

    // A failing regulator is recorded too, so it waits for its next interval instead of retrying every cron.
    await repository.saveRegulatorSettings("ffs", { shortCode: null, jurisdiction: null, scanCadence: "daily" }, now);
    same((await service.scanDueRegulators()).map((r) => ({ id: r.companyId, failed: r.failed })), [{ id: "ffs", failed: 1 }]);
    assert.equal((await repository.listRegulatorSettings()).get("ffs")?.lastScheduledRunSummary, "0 checked, 0 new, 1 failed");

    // Archiving hides the regulator and stops its schedule; restoring brings both back with settings intact.
    await run("UPDATE ci_regulator_settings SET last_scheduled_run_at = '2026-10-01T05:00:00.000Z' WHERE company_id = 'eda'");
    await repository.archiveEntity("company", "eda", now);
    same((await repository.listCompanyPortfolio({ category: "industry_governance" })).map((c) => c.id).sort(), ["ffs", "off"]);
    same((await repository.listArchived("company", { category: "industry_governance" })).map((i) => i.id), ["eda"]);
    scanned.length = 0;
    same((await service.scanDueRegulators()).map((r) => r.companyId), [], "archived regulators are not scanned");
    await repository.restoreEntity("company", "eda", now);
    assert.equal((await repository.listRegulatorSettings()).get("eda")?.scanCadence, "daily");
    same((await service.scanDueRegulators()).map((r) => r.companyId), ["eda"]);
  } finally {
    await mf.dispose();
  }
});
