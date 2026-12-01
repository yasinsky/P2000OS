import { workspaceDb } from "../../workspace/server";
import { looksLikeErrorPage } from "../capture-quality";
import { readStory, summarizeStories, type StoryFacts, type StorySummary } from "./story-facts";
import type { D1DiscoveryRepository } from "./repository";
import { getDiscoveryRepository } from "./server";

/**
 * The customer stories collected for each company, read for who the customer is, the industry and the results
 * the story states. Derived when the page is read from the evidence already stored: nothing is saved, so a
 * story that is recaptured or archived shows correctly at once.
 */

export interface StoryRow {
  evidenceId: string;
  title: string;
  url: string;
  publishedAt: string | null;
  facts: StoryFacts;
}

export interface CompanyStories {
  companyId: string;
  companyName: string;
  directoryUrl: string | null;
  stories: StoryRow[];
  summary: StorySummary;
}

const MAX_STORIES_PER_COMPANY = 300;

type Row = { id: string; title: string; url: string | null; published_at: string | null; text: string | null; listing_source_id: string | null };

/** Dated stories newest first, then the undated ones: a retrieval date never stands in for a publication date. Companies with a customer-stories directory (monitored, or since gone out of date) and the stories collected from it. */
export async function loadCustomerStories(options: { db?: D1Database; repository?: D1DiscoveryRepository; companyId?: string } = {}): Promise<CompanyStories[] | null> {
  const repository = options.repository ?? getDiscoveryRepository();
  if (!(await repository.ready())) return null;
  const db = options.db ?? workspaceDb();
  const lanes = (await repository.list({ companyId: options.companyId, states: ["monitoring", "stale", "done"] })).filter((item) => item.lane === "customer_cases");
  const result: CompanyStories[] = [];
  for (const lane of lanes) {
    const chosen = lane.chosen[0] as { sourceId?: string; url?: string } | undefined;
    if (!chosen?.sourceId) continue;
    const { results } = await db.prepare(`
      SELECT e.id, e.title, COALESCE(e.canonical_url, e.original_url) AS url, e.published_at,
        substr(e.normalized_content, 1, 6000) AS text, json_extract(e.metadata_json, '$.listing_source_id') AS listing_source_id
      FROM ci_evidence e
      WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
        AND json_extract(e.metadata_json, '$.listing_source_id') = ?
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
      ORDER BY e.published_at IS NULL, e.published_at DESC, e.retrieved_at DESC LIMIT ?
    `).bind(lane.companyId, chosen.sourceId, MAX_STORIES_PER_COMPANY).all<Row>();
    const companyName = lane.companyName ?? "Company";
    const stories: StoryRow[] = results
      // A captured error page or empty page is not a story, whatever address it came from.
      .filter((row) => !looksLikeErrorPage({ title: row.title, text: row.text ?? "" }))
      .map((row) => ({
        evidenceId: row.id, title: row.title, url: row.url ?? "", publishedAt: row.published_at,
        facts: readStory({ url: row.url ?? "", title: row.title, text: row.text ?? "", companyName }),
      }));
    result.push({ companyId: lane.companyId, companyName, directoryUrl: chosen.url ?? null, stories, summary: summarizeStories(stories) });
  }
  return result.sort((a, b) => a.companyName.localeCompare(b.companyName));
}
