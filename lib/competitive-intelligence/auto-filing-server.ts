import { env } from "cloudflare:workers";
import { fileNewEvidence } from "./auto-filing";
import { getEventService } from "./event-service-server";
import { getEventRepository } from "./events-repository";
import { getCiRepository } from "./repository";
import { extractSignalsForCompany } from "./signal-server";

export function runAutoFiling() {
  const signals = getCiRepository().signals;
  const events = getEventRepository();
  return fileNewEvidence({
    db: env.DB,
    listCompaniesWithNewEvidence: async (limit) => {
      const rows = await env.DB.prepare(`
        SELECT c.id FROM ci_companies c
        WHERE c.status = 'active' AND c.category = 'competitor'
          AND EXISTS (SELECT 1 FROM ci_evidence e WHERE e.company_id = c.id AND e.retrieved_at > COALESCE(
            (SELECT MAX(o.created_at) FROM ci_operations o WHERE o.company_id = c.id AND o.operation_type = 'signal_extraction'), ''))
        ORDER BY COALESCE((SELECT MAX(o.created_at) FROM ci_operations o WHERE o.company_id = c.id AND o.operation_type = 'signal_extraction'), '')
        LIMIT ?
      `).bind(limit).all<{ id: string }>();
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
