import { getCiRepository } from "./competitive-intelligence/repository";
import { getEventRepository } from "./competitive-intelligence/events-repository";
import { compareIncoming, type ExistingItem, type Finding, type ImpactItem } from "./dataset-files-compare";
import { deriveStatements, withoutDismissed } from "./statements";

/** Everything the app already holds about one company, as comparable items with their sources. */
export async function loadExistingItems(companyId: string): Promise<ExistingItem[]> {
  const repository = getCiRepository();
  const [sources, signals, knowledge, events] = await Promise.all([
    repository.listStatementSources({ companyIds: [companyId], limit: 60 }),
    repository.signals.listSignals({ companyId, limit: 100 }).catch(() => []),
    repository.listCompanyKnowledgeItems(companyId).catch(() => []),
    getEventRepository().listEvents({ companyIds: [companyId], states: ["accepted", "proposed"] }).catch(() => []),
  ]);
  const titles = new Map(sources.map((source) => [source.id, source.title]));
  const statements = deriveStatements(sources);
  const dismissed = await repository.listDismissedStatementIds([...new Set(statements.map((statement) => statement.evidenceId))]);
  const items: ExistingItem[] = withoutDismissed(statements, dismissed).map((statement) => ({
    id: statement.id, kind: "statement", text: statement.text, sourceTitle: titles.get(statement.evidenceId) ?? statement.sourceTitle,
    sourceUrl: null, evidenceIds: [statement.evidenceId], date: null,
  }));
  for (const signal of signals) {
    items.push({
      id: signal.id, kind: "signal", text: signal.statement, sourceTitle: signal.evidence[0]?.evidenceTitle ?? "Signal",
      sourceUrl: signal.evidence[0]?.url ?? null, evidenceIds: [...new Set(signal.evidence.map((entry) => entry.evidenceId))], date: signal.createdAt.slice(0, 10),
    });
  }
  for (const item of knowledge) {
    items.push({
      id: item.id, kind: "knowledge", text: item.statement, sourceTitle: `Company knowledge · ${item.topic}`,
      sourceUrl: item.sources[0]?.sourceUrl ?? null, evidenceIds: [...new Set(item.sources.map((source) => source.evidenceId))], date: item.createdAt.slice(0, 10),
    });
  }
  for (const event of events) {
    items.push({
      id: event.id, kind: "event", text: `${event.description}${event.context ? `. ${event.context}` : ""}`.trim(),
      sourceTitle: `Event · ${event.eventType.replaceAll("_", " ")}`, sourceUrl: event.sourceUrl ?? event.citations[0]?.sourceUrl ?? null,
      evidenceIds: [...new Set(event.citations.map((citation) => citation.evidenceId))], date: event.eventDate,
    });
  }
  return items;
}

export async function compareDraft(companyId: string, markdown: string): Promise<{ findings: Finding[]; existing: ExistingItem[] }> {
  const existing = await loadExistingItems(companyId);
  return { findings: compareIncoming(markdown, existing), existing };
}

/** Briefs and dossiers for the company; those citing evidence behind a finding come first. */
export async function reviewImpact(companyId: string, findings: Finding[]): Promise<ImpactItem[]> {
  const evidenceIds = findings.flatMap((finding) => finding.existing.evidenceIds);
  const outputs = await getCiRepository().listImpactedOutputs(companyId, evidenceIds);
  return outputs
    .map((output): ImpactItem => ({ ...output, href: `/context?tab=dossiers&company=${encodeURIComponent(companyId)}` }))
    .sort((left, right) => Number(right.cites) - Number(left.cites));
}
