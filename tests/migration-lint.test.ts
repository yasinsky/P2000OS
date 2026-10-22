import assert from "node:assert/strict";
import test from "node:test";
import { lintMigrations } from "../scripts/lint-migrations.mjs";

test("migration lint rejects reused numbers but tolerates the shipped 0015 pair", () => {
  assert.deepEqual(lintMigrations(["0015_a.sql", "0015_b.sql", "0016_c.sql"]), []);
  const errors = lintMigrations(["0034_a.sql", "0034_b.sql"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /0034/);
});

test("migration lint requires new migrations to sit above the base branch's latest", () => {
  const base = ["0033_a.sql", "0035_b.sql"];
  assert.deepEqual(lintMigrations([...base, "0036_c.sql"], base), []);
  assert.match(lintMigrations([...base, "0034_late.sql"], base)[0], /0035/);
  assert.match(lintMigrations(["bad.sql"])[0], /NNNN_name/);
});
