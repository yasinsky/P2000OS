import { tableExists } from "../table-exists";
import { urlPathPattern, type PageStructure } from "./page-structure";
import { classifyPageType, PAGE_TYPE_CONFIDENT, type PageType, type PageTypeFeatures, type PageTypeSource } from "./page-type";

/**
 * Templates and page types for shadow-mode page structure (migration 0048). A template is one
 * layout on one company's site; its type is decided once and shared by every page that matches.
 */

export interface ResolvedPageType {
  type: PageType;
  confidence: number;
  source: PageTypeSource;
  signals: string[];
}

export interface TemplateRow {
  companyId: string;
  templateKey: string;
  pathPattern: string;
  pageType: PageType;
  confidence: number;
  source: "heuristic" | "ai" | "manual";
  rationale: string;
  hitCount: number;
  exampleEvidenceId: string | null;
}

type Row = Record<string, unknown>;

export function featuresOf(url: string, page: PageStructure): PageTypeFeatures {
  return {
    url, title: page.title, ogType: page.ogType, jsonLdTypes: page.jsonLdTypes, itemCount: page.stats.itemCount,
    dateCount: page.dates.length, blockCount: page.stats.blockCount, primaryChars: page.stats.primaryChars,
  };
}

export function templatesReady(db: D1Database) {
  return tableExists(db, "ci_page_templates");
}

/** The settled template type wins; otherwise the deterministic guess for this page. */
export async function resolvePageType(db: D1Database, companyId: string, templateKey: string, features: PageTypeFeatures): Promise<ResolvedPageType> {
  const settled = await db.prepare(
    "SELECT page_type AS pageType, confidence FROM ci_page_templates WHERE company_id = ? AND template_key = ? AND source != 'heuristic'",
  ).bind(companyId, templateKey).first<{ pageType: PageType; confidence: number }>();
  if (settled) return { type: settled.pageType, confidence: Number(settled.confidence), source: "template", signals: [] };
  const guess = classifyPageType(features);
  return { type: guess.type, confidence: guess.confidence, source: "heuristic", signals: guess.signals };
}

/**
 * Creates the template or refreshes it. A heuristic template follows the newest heuristic result;
 * a template an AI run or a person settled keeps its type. hit_count is the number of distinct
 * pages recorded, so recording the same evidence twice does not inflate it. Run it after the page's
 * structure row is written.
 */
export function upsertTemplateStatement(db: D1Database, input: {
  companyId: string; templateKey: string; pathPattern: string; resolved: ResolvedPageType; evidenceId: string; now: string;
}) {
  return db.prepare(`
    INSERT INTO ci_page_templates (
      company_id, template_key, path_pattern, page_type, confidence, source, signals_json,
      example_evidence_id, hit_count, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, 'heuristic', ?, ?, 1, ?, ?)
    ON CONFLICT(company_id, template_key) DO UPDATE SET
      hit_count = (SELECT COUNT(*) FROM ci_page_structures WHERE company_id = excluded.company_id AND template_key = excluded.template_key),
      last_seen_at = excluded.last_seen_at,
      example_evidence_id = excluded.example_evidence_id,
      page_type = CASE WHEN ci_page_templates.source = 'heuristic' THEN excluded.page_type ELSE ci_page_templates.page_type END,
      confidence = CASE WHEN ci_page_templates.source = 'heuristic' THEN excluded.confidence ELSE ci_page_templates.confidence END,
      signals_json = CASE WHEN ci_page_templates.source = 'heuristic' THEN excluded.signals_json ELSE ci_page_templates.signals_json END
  `).bind(
    input.companyId, input.templateKey, input.pathPattern, input.resolved.type, input.resolved.confidence,
    JSON.stringify(input.resolved.signals.slice(0, 12)), input.evidenceId, input.now, input.now,
  );
}

export class D1PageTemplateRepository {
  constructor(private readonly db: D1Database) {}

  async ready() {
    return (await tableExists(this.db, "ci_page_structures")) && (await templatesReady(this.db));
  }

  async list(options: { companyId?: string; limit?: number } = {}): Promise<TemplateRow[]> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT company_id AS companyId, template_key AS templateKey, path_pattern AS pathPattern, page_type AS pageType,
             confidence, source, rationale, hit_count AS hitCount, example_evidence_id AS exampleEvidenceId
      FROM ci_page_templates ${options.companyId ? "WHERE company_id = ?" : ""}
      ORDER BY hit_count DESC, template_key LIMIT ?
    `).bind(...(options.companyId ? [options.companyId] : []), Math.min(200, options.limit ?? 100)).all<Row>();
    return results.map((row) => ({
      companyId: String(row.companyId), templateKey: String(row.templateKey), pathPattern: String(row.pathPattern),
      pageType: row.pageType as PageType, confidence: Number(row.confidence), source: row.source as TemplateRow["source"],
      rationale: String(row.rationale ?? ""), hitCount: Number(row.hitCount), exampleEvidenceId: (row.exampleEvidenceId as string | null) ?? null,
    }));
  }

  /** Heuristic templates the deterministic pass was not sure about, most-used first. */
  async uncertain(limit: number): Promise<TemplateRow[]> {
    if (!(await this.ready())) return [];
    const { results } = await this.db.prepare(`
      SELECT company_id AS companyId, template_key AS templateKey, path_pattern AS pathPattern, page_type AS pageType,
             confidence, source, rationale, hit_count AS hitCount, example_evidence_id AS exampleEvidenceId
      FROM ci_page_templates WHERE source = 'heuristic' AND confidence < ? AND example_evidence_id IS NOT NULL
      ORDER BY hit_count DESC, template_key LIMIT ?
    `).bind(PAGE_TYPE_CONFIDENT, Math.min(25, Math.max(1, limit))).all<Row>();
    return results.map((row) => ({
      companyId: String(row.companyId), templateKey: String(row.templateKey), pathPattern: String(row.pathPattern),
      pageType: row.pageType as PageType, confidence: Number(row.confidence), source: "heuristic" as const,
      rationale: String(row.rationale ?? ""), hitCount: Number(row.hitCount), exampleEvidenceId: String(row.exampleEvidenceId),
    }));
  }

  /**
   * What a model gets to see for a template: the URL, title, counts, headings, a few item titles
   * and the first readable blocks of one example page. Never the whole page.
   */
  async describe(template: TemplateRow) {
    const id = template.exampleEvidenceId;
    if (!id) return null;
    const page = await this.db.prepare(`
      SELECT canonical_url AS url, title, og_type AS ogType, json_ld_types AS jsonLd, block_count AS blocks, item_count AS items,
             link_count AS links, primary_chars AS primaryChars, dates_json AS dates
      FROM ci_page_structures WHERE evidence_id = ?
    `).bind(id).first<Row>();
    if (!page) return null;
    const [headings, primary, items, links] = await Promise.all([
      this.db.prepare("SELECT preview, level FROM ci_page_blocks WHERE evidence_id = ? AND kind = 'heading' AND role != 'navigation' ORDER BY ordinal LIMIT 12").bind(id).all<Row>(),
      this.db.prepare("SELECT preview FROM ci_page_blocks WHERE evidence_id = ? AND role = 'primary' AND kind != 'heading' ORDER BY ordinal LIMIT 5").bind(id).all<Row>(),
      this.db.prepare("SELECT title, url FROM ci_page_items WHERE evidence_id = ? ORDER BY ordinal LIMIT 6").bind(id).all<Row>(),
      this.db.prepare("SELECT kind, COUNT(*) AS n FROM ci_page_links WHERE evidence_id = ? GROUP BY kind").bind(id).all<Row>(),
    ]);
    let dateCount = 0;
    try { dateCount = (JSON.parse(String(page.dates ?? "[]")) as unknown[]).length; } catch { dateCount = 0; }
    return {
      url: String(page.url ?? ""),
      pathPattern: template.pathPattern,
      title: String(page.title ?? ""),
      ogType: (page.ogType as string | null) ?? null,
      jsonLdTypes: String(page.jsonLd ?? "").split(",").filter(Boolean),
      counts: { blocks: Number(page.blocks), listedItems: Number(page.items), contentLinks: Number(page.links), datesFound: dateCount, primaryChars: Number(page.primaryChars) },
      headings: headings.results.map((row) => `${"#".repeat(Number(row.level) || 1)} ${String(row.preview)}`),
      openingBlocks: primary.results.map((row) => String(row.preview)),
      listedItemTitles: items.results.map((row) => String(row.title)),
      linkKinds: Object.fromEntries(links.results.map((row) => [String(row.kind), Number(row.n)])),
      heuristicGuess: { type: template.pageType, confidence: template.confidence },
    };
  }

  /** Records the settled type on the template and on every page already recorded under it. */
  async settle(template: Pick<TemplateRow, "companyId" | "templateKey">, outcome: {
    type: PageType; confidence: number; source: "ai" | "manual"; rationale: string; modelId: string | null; now: string;
  }) {
    await this.db.batch([
      this.db.prepare(`
        UPDATE ci_page_templates SET page_type = ?, confidence = ?, source = ?, rationale = ?, model_id = ?, classified_at = ?
        WHERE company_id = ? AND template_key = ?
      `).bind(outcome.type, outcome.confidence, outcome.source, outcome.rationale.slice(0, 400), outcome.modelId, outcome.now, template.companyId, template.templateKey),
      this.db.prepare(`
        UPDATE ci_page_structures SET page_type = ?, page_type_confidence = ?, page_type_source = 'template'
        WHERE company_id = ? AND template_key = ?
      `).bind(outcome.type, outcome.confidence, template.companyId, template.templateKey),
    ]);
  }

  /**
   * Classifies structure rows recorded before page types existed, from the stored columns alone.
   * Deterministic and free; no model is involved. Returns how many rows it touched.
   */
  async classifyStored(limit: number, now: string): Promise<{ classified: number; remaining: number }> {
    if (!(await this.ready())) return { classified: 0, remaining: 0 };
    const { results } = await this.db.prepare(`
      SELECT evidence_id AS evidenceId, company_id AS companyId, canonical_url AS url, skeleton_hash AS skeleton,
             title, og_type AS ogType, json_ld_types AS jsonLd, item_count AS items, dates_json AS dates, block_count AS blocks, primary_chars AS primaryChars
      FROM ci_page_structures WHERE page_type IS NULL ORDER BY evidence_id LIMIT ?
    `).bind(Math.min(100, Math.max(1, limit))).all<Row>();
    for (const row of results) {
      let dateCount = 0;
      try { dateCount = (JSON.parse(String(row.dates ?? "[]")) as unknown[]).length; } catch { dateCount = 0; }
      // Template keys are re-derived here so rows recorded under an older path rule join the current templates.
      const url = String(row.url ?? "");
      const pathPattern = url ? urlPathPattern(url) : "";
      const templateKey = url ? `${pathPattern}#${String(row.skeleton)}` : `#${String(row.skeleton)}`;
      const resolved = await resolvePageType(this.db, String(row.companyId), templateKey, {
        url: String(row.url ?? ""), title: String(row.title ?? ""), ogType: (row.ogType as string | null) ?? null,
        jsonLdTypes: String(row.jsonLd ?? "").split(",").filter(Boolean), itemCount: Number(row.items), dateCount,
        blockCount: Number(row.blocks), primaryChars: Number(row.primaryChars),
      });
      await this.db.batch([
        this.db.prepare("UPDATE ci_page_structures SET page_type = ?, page_type_confidence = ?, page_type_source = ?, template_key = ?, path_pattern = ? WHERE evidence_id = ?")
          .bind(resolved.type, resolved.confidence, resolved.source, templateKey, pathPattern, String(row.evidenceId)),
        upsertTemplateStatement(this.db, {
          companyId: String(row.companyId), templateKey, pathPattern,
          resolved, evidenceId: String(row.evidenceId), now,
        }),
      ]);
    }
    const left = await this.db.prepare("SELECT COUNT(*) AS n FROM ci_page_structures WHERE page_type IS NULL").first<{ n: number }>();
    return { classified: results.length, remaining: Number(left?.n ?? 0) };
  }
}
