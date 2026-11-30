import { workspaceDb } from "../workspace/server";
import { getServerAiRouter } from "../ai-routing/service";
import { readMonthlyCap } from "../monthly-cap";
import { fileNewEvidence } from "./auto-filing";
import { suggestRelevance } from "./feature-relevance";
import { getEventService } from "./event-service-server";
import { getDossierRepository } from "./dossier-server";
import { getEventRepository } from "./events-repository";
import { CI_SOURCE_CLASS_LABELS } from "./onboarding-vocabulary";
import { refreshCompetitorSources } from "./refresh";
import { getCiRepository } from "./repository";
import { getCompetitiveIntelligenceService } from "./service";
import { checkCompanyNames, extractSignalsForCompany, readCompanyNames } from "./signal-server";

/** Evidence that yields nothing is retried only this long, so history can drain batch by batch without looping forever. */
const RECENT_EVIDENCE_MS = 14 * 86_400_000;
const ENRICHMENT_REGULATOR_ITEMS = 3;

export function runAutoFiling() {
  const signals = getCiRepository().signals;
  const events = getEventRepository();
  return fileNewEvidence({
    db: workspaceDb(),
    listCompaniesWithNewEvidence: async (limit) => {
      const rows = await workspaceDb().prepare(`
        SELECT c.id FROM ci_companies c
        WHERE c.status = 'active' AND c.category = 'competitor' AND COALESCE(c.is_self, 0) = 0
          AND EXISTS (SELECT 1 FROM ci_evidence e WHERE e.company_id = c.id AND e.retrieved_at > ?
            AND NOT EXISTS (SELECT 1 FROM ci_evidence_products p WHERE p.evidence_id = e.id AND p.product_type = 'signal'))
        ORDER BY COALESCE((SELECT MAX(o.created_at) FROM ci_operations o WHERE o.company_id = c.id AND o.operation_type = 'signal_extraction'), '')
        LIMIT ?
      `).bind(new Date(Date.now() - RECENT_EVIDENCE_MS).toISOString(), limit).all<{ id: string }>();
      return rows.results.map((row) => row.id);
    },
    extractSignals: async (companyId) => {
      const result = await extractSignalsForCompany(companyId, { onlyUnprocessed: true });
      // Names are read one batch a day and the check needs no AI; neither may stop the signal run.
      await readCompanyNames(companyId).catch(() => undefined);
      await checkCompanyNames(companyId).catch(() => undefined);
      return result;
    },
    listProposedSignals: (companyId, operationId) => signals.listProposedSignalsForSet(companyId, operationId),
    fileSignal: (id) => signals.fileAutomatically(id),
    markSignalProcessed: (evidenceIds, id) => signals.markEvidenceProcessed(evidenceIds, { type: "signal", id }, new Date().toISOString()),
    countProposedSignals: (operationId) => signals.countProposedSignals(operationId),
    completeOperation: (operationId, message) => {
      const completedAt = new Date().toISOString();
      return signals.updateOperation(operationId, { state: "succeeded", stage: "completed", message, completedAt, heartbeatAt: completedAt });
    },
    extractEvents: (companyId) => getEventService().extractEvents(companyId),
    listProposedEvents: (companyId, operationId) => events.listEvents({ companyIds: [companyId], operationId, states: ["proposed"] }),
    fileEvent: (id) => events.fileAutomatically(id),
  });
}

export async function runWeeklyRefresh() {
  const service = getCompetitiveIntelligenceService();
  return refreshCompetitorSources({
    db: workspaceDb(),
    loadRegister: () => getDossierRepository().loadRegister(),
    listCompetitorIds: async () => (await getCiRepository().listCompanies({ category: "competitor" })).map((company) => company.id),
    adoptSource: ({ companyId, url, sourceClass }) => service.createSource(companyId, { url, sourceType: sourceClass, label: CI_SOURCE_CLASS_LABELS[sourceClass] }),
    scanDueSources: (limit) => service.scanDueSources(limit, { competitorsOnly: true }),
  });
}

/** Regulator analysis fills the attributes; relevance suggestions cover one competitor per run. */
export async function runEnrichment() {
  const cap = await readMonthlyCap(workspaceDb());
  if (cap.capUsd == null || cap.exceeded) return { status: "skipped" as const };
  const repository = getCiRepository();
  const service = getCompetitiveIntelligenceService();
  const evidenceIds = await repository.listUnanalysedRegulatorEvidence(ENRICHMENT_REGULATOR_ITEMS);
  for (const id of evidenceIds) await service.analyzeEvidence(id).catch(() => null);
  const companies = await repository.listCompanies({ category: "competitor" });
  const active = companies.filter((company) => company.status === "active");
  const own = active.find((company) => company.isSelf);
  let suggested = 0;
  if (own) {
    const ownItems = (await repository.listCompanyKnowledgeItems(own.id)).filter((item) => item.topic === "product");
    for (const company of active.filter((item) => !item.isSelf)) {
      const items = (await repository.listCompanyKnowledgeItems(company.id)).filter((item) => item.topic === "product" && !item.relevance);
      if (!items.length) continue;
      const sources = [...ownItems, ...items].flatMap((item) => item.sources.map((source) => source.evidenceId));
      const publicOnly = [...ownItems, ...items].every((item) => item.sources.length > 0) && !(await repository.listPrivateEvidenceIds(sources)).length;
      const results = await suggestRelevance({
        router: getServerAiRouter(), competitor: company.name, companyId: company.id, ownProduct: ownItems.map((item) => item.statement), items,
        dataSensitivity: publicOnly ? "public" : "internal",
      });
      for (const result of results) await repository.setKnowledgeRelevance(result.id, result.relevance, "ai");
      suggested = results.length;
      break;
    }
  }
  return { status: "completed" as const, regulatorItems: evidenceIds.length, relevanceSuggested: suggested };
}

/** Refresh first, so what it captures can be filed in the same run. */
export async function runDailyWork() {
  const step = <T,>(run: () => Promise<T>) => run().catch((error: unknown) => ({ status: "failed" as const, reason: error instanceof Error ? error.message : "Unknown error" }));
  const refresh = await step(runWeeklyRefresh);
  const filing = await step(runAutoFiling);
  const enrichment = await step(runEnrichment);
  return { refresh, filing, enrichment };
}
