import { deriveStatements, withoutDismissed } from "../statements";
import type { D1CompetitiveIntelligenceRepository } from "./repository";
import type { D1EventRepository } from "./events-repository";

/** Follow stored citations, not model applicability or regulatory triage status. */
export async function loadRegulatoryConnections(repository: D1CompetitiveIntelligenceRepository, events: D1EventRepository, companyId: string, evidenceId: string) {
  const [sources, dismissed, signals, dates] = await Promise.all([
    repository.listStatementSources({ companyIds: [companyId], evidenceIds: [evidenceId], limit: 1 }),
    repository.listDismissedStatementIds([evidenceId]),
    repository.signals.listSignals({ companyIds: [companyId], evidenceId, limit: 100 }),
    events.listEvents({ companyIds: [companyId], evidenceId, includeArchived: true }),
  ]);
  return {
    statementCount: withoutDismissed(deriveStatements(sources), dismissed).length,
    signals: signals.map((signal) => ({ id: signal.id, statement: signal.statement })),
    events: dates.map((event) => ({ id: event.id, state: event.state, description: event.description, eventDate: event.eventDate, datePrecision: event.datePrecision, operationId: event.operationId, companyArchived: event.companyArchived })),
  };
}

export type RegulatoryConnections = Awaited<ReturnType<typeof loadRegulatoryConnections>>;
