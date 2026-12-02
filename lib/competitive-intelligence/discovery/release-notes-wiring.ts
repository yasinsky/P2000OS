import { providerKey } from "../../credentials/runtime";
import { assertWithinMonthlyCap } from "../../monthly-cap";
import { D1UsageEventTelemetry } from "../../ai-telemetry/d1-usage-telemetry";
import { workspaceDb } from "../../workspace/server";
import { acquirePublicDocument } from "../collection";
import { getCiRepository } from "../repository";
import { getCompetitiveIntelligenceService } from "../service";
import { runTavilySearch } from "../tavily-discovery";
import { CiValidationError } from "../types";
import { getDiscoveryRepository } from "./server";
import { D1LookalikeStore } from "../lookalikes";
import { confirmReleaseNotes, decideLookalike, proposeReleaseNotes, type ConfirmDeps, type ProposeResult, type ReleaseNotesDeps } from "./release-notes-flow";
import type { DiscoveryOrigin } from "./lifecycle";

/** Production wiring for the release-notes lane: Tavily search, the shared page reader, the source register. */

const MAX_PAGE_TEXT = 20_000;

export async function tavilySearch({ query, domain }: { query: string; domain: string | null }) {
  const apiKey = providerKey("tavily");
  if (!apiKey) return [];
  await assertWithinMonthlyCap(workspaceDb(), new Date(), ["tavily"]);
  const startedAt = Date.now();
  const response = await runTavilySearch({
    query, apiKey, searchDepth: "basic", maxResults: 8, includeAnswer: false,
    ...(domain ? { includeDomains: [domain] } : {}),
  });
  const credits = response ? (response.usage?.credits ?? 1) : 0;
  await new D1UsageEventTelemetry(workspaceDb()).reportUsageEvent({
    external_event_id: `tavily-release-notes:${crypto.randomUUID()}`,
    timestamp: new Date().toISOString(),
    project: "pmm-os",
    module: "competitor-intelligence",
    workflow: "content-discovery",
    task: "release-notes-search",
    provider: "tavily",
    model: "tavily-search-basic",
    environment: process.env.NODE_ENV === "production" ? "production" : "development",
    usage: {
      input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0,
      image_units: 0, audio_units: 0, tool_calls: 0, page_count: 0,
      search_count: response ? 1 : 0, credit_count: credits, browser_minutes: 0,
    },
    latency_ms: Date.now() - startedAt,
    retry_count: 0,
    status: response?.results?.length ? "success" : response ? "partial" : "failed",
    request_id: response?.requestId,
    metadata: { operation: "release_notes_search", scoped_to_domain: Boolean(domain), result_count: response?.results?.length ?? 0 },
    raw_usage: { provider_credits: credits },
  }).catch(() => undefined);
  return (response?.results ?? [])
    .filter((result): result is typeof result & { url: string } => Boolean(result.url))
    .map((result) => ({ url: result.url, title: result.title, snippet: result.content?.replace(/\s+/g, " ").trim().slice(0, 280) }));
}

async function readPage(url: string) {
  try {
    const document = await acquirePublicDocument(url);
    return { title: document.title, text: document.normalizedContent.slice(0, MAX_PAGE_TEXT), finalUrl: document.finalUrl };
  } catch {
    return null;
  }
}

/** What is remembered as another organisation, for one company. */
function lookalikesFor(companyId: string): NonNullable<ReleaseNotesDeps["lookalikes"]> {
  const store = new D1LookalikeStore(workspaceDb());
  return {
    list: async () => (await store.list(companyId)).map((item) => ({ url: item.url, host: item.host, reason: item.reason })),
    remember: (input) => store.remember({ companyId, ...input, now: new Date().toISOString() }),
    forget: (url) => store.forget(companyId, url),
  };
}

async function proposeDeps(companyId: string): Promise<ReleaseNotesDeps> {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  const existing = await repository.listSources(companyId);
  return {
    repository: getDiscoveryRepository(),
    company,
    existingCanonicalUrls: new Set(existing.map((source) => source.canonicalUrl)),
    knownHits: async () => {
      const { results } = await workspaceDb().prepare(`
        SELECT DISTINCT COALESCE(m.final_url, m.requested_url) AS url, e.title AS title
        FROM ci_scan_manifest m
        JOIN ci_company_profile_scan_runs r ON r.id = m.scan_id
        LEFT JOIN ci_evidence e ON e.id = m.evidence_id
        WHERE r.company_id = ? AND m.source_class = 'release_notes' AND m.decision != 'ignore'
        ORDER BY (m.evidence_id IS NOT NULL) DESC, m.created_at DESC LIMIT 12
      `).bind(companyId).all<{ url: string; title: string | null }>();
      return results.map((row) => ({ url: row.url, ...(row.title ? { title: row.title } : {}) }));
    },
    existingSource: async () => {
      const found = existing.find((source) => source.sourceType === "release_notes" && source.enabled && source.monitoringState === "monitor");
      return found ? { id: found.id, url: found.url, label: found.label } : null;
    },
    ...(providerKey("tavily") ? { search: tavilySearch } : {}),
    lookalikes: lookalikesFor(companyId),
    // The company's own site says what field it is in; one page is enough, and it is only read when a candidate has to be judged.
    ownPages: async () => {
      const page = company.websiteUrl ? await readPage(company.websiteUrl) : null;
      return page ? [{ title: page.title, text: page.text }] : [];
    },
    readPage,
    now: () => new Date().toISOString(),
  };
}

export async function proposeReleaseNotesFor(companyId: string, options: { origin: DiscoveryOrigin; refresh?: boolean }): Promise<ProposeResult> {
  return proposeReleaseNotes(await proposeDeps(companyId), options);
}

export async function decideLookalikeFor(workstreamId: string, url: string, action: "reject" | "restore") {
  const workstream = await getDiscoveryRepository().get(workstreamId);
  if (!workstream) throw new CiValidationError("This release-notes workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  return decideLookalike({ repository: getDiscoveryRepository(), lookalikes: lookalikesFor(workstream.companyId), now: () => new Date().toISOString() }, { workstreamId, url, action });
}

function confirmDeps(): ConfirmDeps {
  const repository = getCiRepository();
  const service = getCompetitiveIntelligenceService();
  return {
    repository: getDiscoveryRepository(),
    now: () => new Date().toISOString(),
    async findSource(companyId, canonicalUrl) {
      const found = (await repository.listSources(companyId)).find((source) => source.canonicalUrl === canonicalUrl);
      return found ? { id: found.id, url: found.url, label: found.label } : null;
    },
    async createSource(input) {
      const source = await service.createSource(input.companyId, { url: input.url, label: input.label, sourceType: "release_notes", cadenceHours: input.cadenceHours });
      return { id: source.id, url: source.url, label: source.label };
    },
    async noteSource(sourceId, note) {
      await repository.updateSourceRegister(sourceId, { registerNote: note, monitoringState: "monitor" }, new Date().toISOString());
    },
  };
}

export function confirmReleaseNotesFor(workstreamId: string, url: string) {
  return confirmReleaseNotes(confirmDeps(), { workstreamId, url });
}

/**
 * Companies worth a release-notes search: active, not a regulator, no release-notes source yet, and no
 * decision already made for the lane. Up to `limit`, so one request stays bounded.
 */
export async function companiesNeedingReleaseNotes(limit: number): Promise<string[]> {
  const repository = getCiRepository();
  const discovery = getDiscoveryRepository();
  const [companies, workstreams] = await Promise.all([repository.listCompanies(), discovery.ready().then((ready) => (ready ? discovery.list({}) : []))]);
  const decided = new Set(workstreams.filter((item) => item.lane === "release_notes" && item.state !== "proposed").map((item) => item.companyId));
  const eligible: string[] = [];
  for (const company of companies) {
    if (eligible.length >= limit) break;
    if (company.status !== "active" || company.category === "industry_governance" || decided.has(company.id) || !company.websiteUrl) continue;
    const sources = await repository.listSources(company.id);
    if (sources.some((source) => source.sourceType === "release_notes" && source.enabled)) continue;
    eligible.push(company.id);
  }
  return eligible;
}
