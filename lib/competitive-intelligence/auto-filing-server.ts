import { env } from "cloudflare:workers";
import { fileNewEvidence } from "./auto-filing";
import { getEventService } from "./event-service-server";
import { getDossierRepository } from "./dossier-server";
import { getEventRepository } from "./events-repository";
import { CI_SOURCE_CLASS_LABELS } from "./onboarding-vocabulary";
import { refreshCompetitorSources } from "./refresh";
import { getCiRepository } from "./repository";
import { getCompetitiveIntelligenceService } from "./service";
import { extractSignalsForCompany } from "./signal-server";

/** Evidence that yields nothing is retried only this long, so history can drain batch by batch without looping forever. */
const RECENT_EVIDENCE_MS = 14 * 86_400_000;

export function runAutoFiling() {
  const signals = getCiRepository().signals;
  const events = getEventRepository();
  return fileNewEvidence({
    db: env.DB,
    listCompaniesWithNewEvidence: async (limit) => {
      const rows = await env.DB.prepare(`
        SELECT c.id FROM ci_companies c
        WHERE c.status = 'active' AND c.category = 'competitor'
          AND EXISTS (SELECT 1 FROM ci_evidence e WHERE e.company_id = c.id AND e.retrieved_at > ?
            AND NOT EXISTS (SELECT 1 FROM ci_evidence_products p WHERE p.evidence_id = e.id AND p.product_type = 'signal'))
        ORDER BY COALESCE((SELECT MAX(o.created_at) FROM ci_operations o WHERE o.company_id = c.id AND o.operation_type = 'signal_extraction'), '')
        LIMIT ?
      `).bind(new Date(Date.now() - RECENT_EVIDENCE_MS).toISOString(), limit).all<{ id: string }>();
      return rows.results.map((row) => row.id);
    },
    extractSignals: extractSignalsForCompany,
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
    db: env.DB,
    loadRegister: () => getDossierRepository().loadRegister(),
    adoptSource: ({ companyId, url, sourceClass }) => service.createSource(companyId, { url, sourceType: sourceClass, label: CI_SOURCE_CLASS_LABELS[sourceClass] }),
    scanDueSources: (limit) => service.scanDueSources(limit, { competitorsOnly: true }),
  });
}

/** Refresh first, so what it captures can be filed in the same run. */
export async function runDailyWork() {
  const refresh = await runWeeklyRefresh();
  const filing = await runAutoFiling();
  return { refresh, filing };
}
