import { readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// 0015 shipped twice before this check existed and is already applied in production.
export const GRANDFATHERED_DUPLICATES = new Set(["0015"]);

const numberOf = (name) => /^(\d{4})_.+\.sql$/.exec(name)?.[1];

// `files` is the current drizzle/ listing; `baseFiles` the listing on the base branch (optional).
export function lintMigrations(files, baseFiles) {
  const errors = [];
  const sql = files.filter((name) => name.endsWith(".sql"));
  const byNumber = new Map();
  for (const name of sql) {
    const number = numberOf(name);
    if (!number) { errors.push(`${name}: expected a NNNN_name.sql file name.`); continue; }
    byNumber.set(number, [...(byNumber.get(number) ?? []), name]);
  }
  for (const [number, names] of byNumber) {
    if (names.length > 1 && !GRANDFATHERED_DUPLICATES.has(number)) {
      errors.push(`Migration number ${number} is used by ${names.join(" and ")}. Rebase on main and renumber the newer one.`);
    }
  }
  if (baseFiles) {
    const base = new Set(baseFiles);
    const baseMax = Math.max(0, ...baseFiles.map((name) => Number(numberOf(name) ?? 0)));
    for (const name of sql.filter((file) => !base.has(file))) {
      const number = numberOf(name);
      if (number && Number(number) <= baseMax) {
        errors.push(`${name} is numbered at or below main's latest (${String(baseMax).padStart(4, "0")}). Rebase on main and renumber it above ${String(baseMax).padStart(4, "0")}.`);
      }
    }
  }
  return errors;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const baseRef = process.argv[2];
  const baseFiles = baseRef
    ? execFileSync("git", ["ls-tree", "--name-only", `${baseRef}:drizzle/`], { encoding: "utf8" }).split("\n").filter(Boolean)
    : undefined;
  const errors = lintMigrations(readdirSync("drizzle"), baseFiles);
  if (errors.length) {
    for (const error of errors) console.error(`::error::${error}`);
    process.exit(1);
  }
  console.log("Migration numbering is consistent.");
}
