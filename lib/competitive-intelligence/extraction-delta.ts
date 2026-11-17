import { tableExists } from "../table-exists";
import { blockIdFor } from "./page-structure";

/**
 * Delta extraction: a model should read what it has not read before.
 *
 * A "unit" is one evidence line (the span the extractor already cites), identified by the
 * content hash of its text. The ledger records which units a task has read at a given
 * extraction version; page chrome (text repeated across the company's pages) is never worth
 * reading. Spans keep their original ids, so citations still resolve against the full set.
 */

export interface DeltaSpan {
  evidenceId: string;
  evidenceSpanId: string;
  text: string;
}

export interface DeltaSelection<T extends DeltaSpan> {
  /** Spans the model should read, in original order. */
  fresh: T[];
  /** Unit id for each fresh span, aligned by index. */
  freshUnitIds: string[];
  skippedProcessed: number;
  skippedChrome: number;
  /** Short lines left behind because no substantial line was new (they never justify a model call alone). */
  skippedShort: number;
}

/** Lines too short to carry a fact are not worth a ledger row or a skip decision. */
const MIN_UNIT_CHARS = 25;

export function unitIdFor(text: string) {
  return blockIdFor(text);
}

export function selectDelta<T extends DeltaSpan>(spans: T[], processed: Set<string>, chrome: Set<string>): DeltaSelection<T> {
  const fresh: T[] = [];
  const freshUnitIds: string[] = [];
  let skippedProcessed = 0;
  let skippedChrome = 0;
  for (const span of spans) {
    const id = unitIdFor(span.text);
    if (span.text.length >= MIN_UNIT_CHARS && chrome.has(id)) { skippedChrome += 1; continue; }
    if (span.text.length >= MIN_UNIT_CHARS && processed.has(id)) { skippedProcessed += 1; continue; }
    fresh.push(span);
    freshUnitIds.push(id);
  }
  // Short lines (labels, button text) give context to a new passage on the same page but never
  // justify a read on their own.
  const substantial = new Set(fresh.filter((span) => span.text.length >= MIN_UNIT_CHARS).map((span) => span.evidenceId));
  const keep = fresh.map((span) => span.text.length >= MIN_UNIT_CHARS || substantial.has(span.evidenceId));
  return {
    fresh: fresh.filter((_, index) => keep[index]),
    freshUnitIds: freshUnitIds.filter((_, index) => keep[index]),
    skippedProcessed,
    skippedChrome,
    skippedShort: keep.filter((flag) => !flag).length,
  };
}

export function deltaEnabled(env: Record<string, string | undefined> = typeof process === "undefined" ? {} : process.env) {
  return (env.EVENT_DELTA_EXTRACTION ?? "on").toLowerCase() !== "off";
}

const MAX_PARAMS = 100;
const ROWS_PER_STATEMENT = 14; // 6 columns each stays under the 100-parameter limit
const STATEMENTS_PER_BATCH = 10;
const MAX_MARKS_PER_RUN = 1_500;

export class D1ExtractionLedger {
  constructor(private readonly db: D1Database) {}

  private ready() {
    return tableExists(this.db, "ci_extraction_ledger");
  }

  /** Unit ids this task has already read for the company. Empty when the table is not migrated. */
  async processed(companyId: string, task: string, version: string, unitIds: string[]): Promise<Set<string>> {
    if (!(await this.ready()) || !unitIds.length) return new Set();
    const unique = [...new Set(unitIds)];
    const seen = new Set<string>();
    const chunk = MAX_PARAMS - 3;
    for (let start = 0; start < unique.length; start += chunk) {
      const part = unique.slice(start, start + chunk);
      const { results } = await this.db.prepare(
        `SELECT unit_id AS unitId FROM ci_extraction_ledger WHERE company_id = ? AND task = ? AND version = ? AND unit_id IN (${part.map(() => "?").join(",")})`,
      ).bind(companyId, task, version, ...part).all<{ unitId: string }>();
      for (const row of results) seen.add(row.unitId);
    }
    return seen;
  }

  /** Records units as read. Call only after the model actually completed over them. */
  async mark(companyId: string, task: string, version: string, units: Array<{ unitId: string; evidenceId: string }>, now: string): Promise<number> {
    if (!(await this.ready())) return 0;
    const byId = new Map<string, string>();
    for (const unit of units) if (!byId.has(unit.unitId)) byId.set(unit.unitId, unit.evidenceId);
    const rows = [...byId].slice(0, MAX_MARKS_PER_RUN);
    const statements: D1PreparedStatement[] = [];
    for (let start = 0; start < rows.length; start += ROWS_PER_STATEMENT) {
      const part = rows.slice(start, start + ROWS_PER_STATEMENT);
      statements.push(this.db.prepare(
        `INSERT OR IGNORE INTO ci_extraction_ledger (company_id, task, version, unit_id, first_evidence_id, processed_at) VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`,
      ).bind(...part.flatMap(([unitId, evidenceId]) => [companyId, task, version, unitId, evidenceId, now])));
    }
    for (let start = 0; start < statements.length; start += STATEMENTS_PER_BATCH) {
      await this.db.batch(statements.slice(start, start + STATEMENTS_PER_BATCH));
    }
    return rows.length;
  }
}
