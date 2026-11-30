import { tableExists } from "../table-exists";
import { PAGE_STRUCTURE_VERSION, templateKey, urlPathPattern, type PageStructure } from "./page-structure";
import { featuresOf, resolvePageType, templatesReady, upsertTemplateStatement } from "./page-template-repository";

/**
 * Shadow persistence for derived page structure (migration 0047). Rows are rebuilt per
 * evidence, never read by the product yet, and never allowed to block evidence ingestion.
 */

export const PAGE_STRUCTURE_LIMITS = { blocks: 200, items: 100, links: 80, previewChars: 160, chromeIds: 2_000, minPagesForChrome: 3, statementsPerBatch: 10 } as const;

// D1 allows 100 bound parameters per statement.
const MAX_PARAMS = 90;

export interface PageStructureRecordInput {
  evidenceId: string;
  companyId: string;
  canonicalUrl: string | null;
  structure: PageStructure;
  now: string;
}

export class D1PageStructureRepository {
  constructor(private readonly db: D1Database) {}

  private ready() {
    return tableExists(this.db, "ci_page_structures");
  }

  /**
   * Blocks that appear on several different pages of the company's site are site chrome.
   * Needs a few captured pages before it says anything.
   */
  async chromeBlockIds(companyId: string): Promise<Set<string>> {
    if (!(await this.ready())) return new Set();
    const { results } = await this.db.prepare(`
      SELECT b.block_id AS blockId
      FROM ci_page_blocks b JOIN ci_page_structures s ON s.evidence_id = b.evidence_id
      WHERE s.company_id = ? AND s.canonical_url IS NOT NULL
      GROUP BY b.block_id
      HAVING COUNT(DISTINCT s.canonical_url) >= ?
      LIMIT ?
    `).bind(companyId, PAGE_STRUCTURE_LIMITS.minPagesForChrome, PAGE_STRUCTURE_LIMITS.chromeIds).all<{ blockId: string }>();
    return new Set(results.map((row) => row.blockId));
  }

  /** Replaces the structure of one evidence row. Returns false when the tables are not migrated. */
  async record(input: PageStructureRecordInput): Promise<boolean> {
    if (!(await this.ready())) return false;
    const { structure: page, evidenceId } = input;
    const url = input.canonicalUrl ?? "";
    const statements: D1PreparedStatement[] = [
      ...["ci_page_structures", "ci_page_blocks", "ci_page_items", "ci_page_links"].map((table) =>
        this.db.prepare(`DELETE FROM ${table} WHERE evidence_id = ?`).bind(evidenceId)),
      ...this.multiInsert("ci_page_blocks",
        ["evidence_id", "ordinal", "block_id", "region", "kind", "level", "role", "simhash", "char_count", "preview"],
        page.blocks.slice(0, PAGE_STRUCTURE_LIMITS.blocks).map((block) => [
          evidenceId, block.ordinal, block.id, block.region, block.kind, block.level, block.role, block.simhash,
          block.text.length, block.text.slice(0, PAGE_STRUCTURE_LIMITS.previewChars),
        ])),
      ...this.multiInsert("ci_page_items",
        ["evidence_id", "ordinal", "group_index", "title", "url", "date_iso", "date_precision", "teaser"],
        page.items.slice(0, PAGE_STRUCTURE_LIMITS.items).map((item, index) => [
          evidenceId, index, item.group, item.title, item.url, item.date?.iso ?? null, item.date?.precision ?? null, item.teaser,
        ])),
      ...this.multiInsert("ci_page_links",
        ["evidence_id", "ordinal", "href", "text", "kind", "region", "same_site", "block_ordinal", "context"],
        page.links
          .filter((link) => link.kind === "cta" || link.kind === "content" || link.kind === "contact")
          .slice(0, PAGE_STRUCTURE_LIMITS.links)
          .map((link, index) => [
            evidenceId, index, link.href.slice(0, 1_000), link.text, link.kind, link.region,
            link.sameSite === null ? null : link.sameSite ? 1 : 0, link.blockOrdinal, link.context.slice(0, 160),
          ])),
    ];
    // The structure row goes last: until it exists the evidence still counts as pending, so a
    // write that stops part-way is retried rather than mistaken for done.
    const key = url ? templateKey(url, page) : `#${page.skeletonHash}`;
    const pattern = url ? urlPathPattern(url) : "";
    // Page type needs migration 0048; before it is applied the row is written without one.
    const typed = await templatesReady(this.db);
    const resolved = typed ? await resolvePageType(this.db, input.companyId, key, featuresOf(url, page)) : null;
    const header = this.db.prepare(`
        INSERT INTO ci_page_structures (
          evidence_id, company_id, canonical_url, extractor_version, template_key, path_pattern, skeleton_hash,
          title, language, og_type, json_ld_types, noindex, block_count, total_chars, primary_chars,
          boilerplate_chars, link_count, item_count, dates_json, created_at${resolved ? ", page_type, page_type_confidence, page_type_source" : ""}
        ) VALUES (${Array.from({ length: resolved ? 23 : 20 }, () => "?").join(", ")})
      `).bind(
        evidenceId, input.companyId, input.canonicalUrl, PAGE_STRUCTURE_VERSION, key, pattern, page.skeletonHash,
        page.title.slice(0, 300), page.language, page.ogType, page.jsonLdTypes.join(","), page.noindex ? 1 : 0,
        page.stats.blockCount, page.stats.totalChars, page.stats.primaryChars, page.stats.boilerplateChars,
        page.stats.linkCount, page.stats.itemCount, JSON.stringify(page.dates.slice(0, 12)), input.now,
        ...(resolved ? [resolved.type, resolved.confidence, resolved.source] : []),
      );
    const all = [...statements, header, ...(resolved ? [upsertTemplateStatement(this.db, { companyId: input.companyId, templateKey: key, pathPattern: pattern, resolved, evidenceId, now: input.now })] : [])];
    // Small batches: a single batch of ~55 statements for a 1,500-block page was killed with
    // "Worker exceeded resource limits" in production, while parsing the same page was fine.
    for (let start = 0; start < all.length; start += PAGE_STRUCTURE_LIMITS.statementsPerBatch) {
      await this.db.batch(all.slice(start, start + PAGE_STRUCTURE_LIMITS.statementsPerBatch));
    }
    return true;
  }

  async get(evidenceId: string) {
    if (!(await this.ready())) return null;
    return this.db.prepare("SELECT * FROM ci_page_structures WHERE evidence_id = ?").bind(evidenceId).first<Record<string, unknown>>();
  }

  /** Items found on a listing page, in page order. */
  async items(evidenceId: string): Promise<Array<{ title: string; url: string | null; dateIso: string | null; datePrecision: "day" | "month" | null }>> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare("SELECT title, url, date_iso AS dateIso, date_precision AS datePrecision FROM ci_page_items WHERE evidence_id = ? ORDER BY ordinal")
      .bind(evidenceId).all<{ title: string; url: string | null; dateIso: string | null; datePrecision: "day" | "month" | null }>();
    return results;
  }

  /** In-content and call-to-action links to the same site, in page order (site chrome is not stored). */
  async sameSiteLinks(evidenceId: string): Promise<Array<{ href: string; text: string }>> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare("SELECT href, text FROM ci_page_links WHERE evidence_id = ? AND same_site = 1 AND kind IN ('content', 'cta') ORDER BY ordinal")
      .bind(evidenceId).all<{ href: string; text: string }>();
    return results;
  }

  private multiInsert(table: string, columns: string[], rows: unknown[][]): D1PreparedStatement[] {
    const perStatement = Math.max(1, Math.floor(MAX_PARAMS / columns.length));
    const statements: D1PreparedStatement[] = [];
    for (let start = 0; start < rows.length; start += perStatement) {
      const chunk = rows.slice(start, start + perStatement);
      const placeholders = chunk.map(() => `(${columns.map(() => "?").join(", ")})`).join(", ");
      statements.push(this.db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES ${placeholders}`).bind(...chunk.flat()));
    }
    return statements;
  }
}
