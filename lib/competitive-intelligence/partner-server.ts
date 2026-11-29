import { getServerAiRouter } from "../ai-routing/service";
import { getCiRepository } from "./repository";
import { runLinkRefreshAfterWrite } from "./links-after-write";
import { linkCompanyEntities, productsFromSite } from "./entity-linking";
import { runPartnerProposal } from "./partner-proposal";
import { runRegulationProposal } from "./regulation-proposal";
import { runRegulationResearch, waitingForResearch } from "./regulation-research";
import { runTavilySearch } from "./tavily-discovery";
import { regulationCandidates, type RegulationKind } from "./regulation-candidates";
import { D1UsageEventTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import { providerKey } from "../credentials/runtime";
import { assertWithinMonthlyCap } from "../monthly-cap";
import { workspaceDb } from "../workspace/server";
import { CiValidationError } from "./types";

// Server wiring for partner proposals and the review decision. The library takes a store so
// tests can run it against Miniflare with a fake router.

export async function proposePartnersForCompany(companyId: string) {
  const repository = getCiRepository();
  return runPartnerProposal(companyId, {
    store: repository.entities,
    getCompany: (id) => repository.getCompany(id),
    resolveRouter: getServerAiRouter,
  });
}

/** Rewrites the links from a company's statements to its products and accepted partners. */
export async function refreshLinksForCompany(companyId: string) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  return linkCompanyEntities(company, {
    entities: repository.entities,
    listProducts: productsFromSite(repository.db, company),
    listRegulations: async () => (await repository.listRegulations()).filter((item) => item.state === "tracked"),
  });
}

/** Brings a company's links up to date after accepted content or products changed; never throws. */
export function refreshLinksAfterWrite(companyId: string) {
  return runLinkRefreshAfterWrite(companyId, refreshLinksForCompany);
}

/** Rewrites the links of every active company, after the set of tracked regulations changed. */
export async function refreshLinksForAllCompanies() {
  const repository = getCiRepository();
  const companies = (await repository.listCompanies()).filter((company) => company.status === "active");
  let links = 0;
  let failed = 0;
  for (const company of companies) {
    try { links += (await refreshLinksForCompany(company.id)).links; } catch { failed += 1; }
  }
  return { companies: companies.length, links, failed };
}

export async function decidePartnerProposal(partnerId: string, decision: unknown) {
  if (decision !== "accepted" && decision !== "rejected") {
    throw new CiValidationError("Choose accepted or rejected.", "INVALID_PARTNER_DECISION");
  }
  const repository = getCiRepository();
  const changed = await repository.entities.decidePartner(partnerId, decision, new Date().toISOString());
  if (!changed) throw new CiValidationError("This partner is not waiting for a decision.", "PARTNER_NOT_PROPOSED", 409);
  // An accepted partner starts linking to the statements that name it. The decision stands even if linking fails.
  let links: number | null = null;
  if (decision === "accepted") {
    const companyId = await repository.entities.getPartnerCompany(partnerId);
    if (companyId) links = await refreshLinksForCompany(companyId).then((run) => run.links).catch(() => null);
  }
  return { partnerId, state: decision, links };
}

/** Reads the statements companies make about what they support or comply with and proposes regulation names for review. */
export function proposeRegulationsFromStatements() {
  return runRegulationProposal({ store: getCiRepository().entities, resolveRouter: getServerAiRouter });
}

/** Researches one name on the web (Tavily), within the monthly cap, and stores the cited explanation. */
export async function researchRegulationName(name: string, kind: RegulationKind) {
  const apiKey = providerKey("tavily");
  if (!apiKey) throw new CiValidationError("Web research is not configured.", "RESEARCH_NOT_CONFIGURED", 503);
  await assertWithinMonthlyCap(workspaceDb(), new Date(), ["tavily"]);
  const entities = getCiRepository().entities;
  const telemetry = new D1UsageEventTelemetry(workspaceDb());
  return runRegulationResearch({
    name, kind,
    search: async (query) => {
      const startedAt = Date.now();
      const response = await runTavilySearch({ query, apiKey, maxResults: 6, includeAnswer: "advanced" });
      // The call is reported like the profile scan's searches, so it shows in cost views; a reporting failure never stops the research.
      const credits = response?.usage?.credits ?? 2;
      await telemetry.reportUsageEvent({
        external_event_id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        project: "pmm-os",
        module: "competitor-intelligence",
        workflow: "regulation-research",
        task: "search-grounded-research",
        provider: "tavily",
        model: "tavily-search-advanced",
        environment: process.env.NODE_ENV === "production" ? "production" : "development",
        usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, image_units: 0, audio_units: 0, tool_calls: 0, page_count: 0, search_count: response ? 1 : 0, credit_count: response ? credits : 0, browser_minutes: 0 },
        latency_ms: Date.now() - startedAt,
        retry_count: 0,
        status: response?.answer ? "success" : "partial",
        request_id: response?.requestId,
        trace_id: crypto.randomUUID(),
        metadata: { operation: "regulation_research", provider_credits: credits },
        raw_usage: { query_count: 1, successful_query_count: response ? 1 : 0, provider_credits: credits },
      }).catch(() => undefined);
      return response;
    },
    save: (research) => entities.saveRegulationResearch(research, new Date().toISOString()),
  });
}

/** How many undecided names one press researches; the monthly cap still applies to each. */
export const RESEARCH_BATCH_LIMIT = 10;

/** Researches the undecided names that have no explanation yet, most-mentioned first, up to the batch limit. */
export async function researchUndecidedNames(limit = RESEARCH_BATCH_LIMIT) {
  if (!providerKey("tavily")) throw new CiValidationError("Web research is not configured.", "RESEARCH_NOT_CONFIGURED", 503);
  const repository = getCiRepository();
  const [signals, regulations, researched] = await Promise.all([repository.signals.listAcceptedStatements(), repository.listRegulations(), repository.entities.listRegulationResearch()]);
  const decided = new Set(regulations.map((item) => item.slug));
  const found = regulationCandidates(signals, decided);
  const listed = new Set(found.map((item) => item.slug));
  const proposals = (await repository.entities.listRegulationProposals(decided).catch(() => [])).filter((item) => !listed.has(item.slug));
  const { batch, remaining } = waitingForResearch([...found, ...proposals], new Set(researched.keys()), limit);
  let done = 0;
  let nothing = 0;
  for (const item of batch) {
    const result = await researchRegulationName(item.name, item.kind);
    if (result.status === "researched") done += 1; else nothing += 1;
  }
  return { researched: done, noResult: nothing, remaining };
}
