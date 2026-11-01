import { quarterOf } from "./gap-check";
import { findRegulations, topRelationValues } from "./regulation-candidates";

/**
 * Narrative over time: dominant themes, regions, regulations and events per quarter for
 * each company. Counts over filed Signals and events, so it costs nothing to show and
 * adds no claim of its own. Unreviewed items are counted and declared. Client-safe.
 */

export interface NarrativeSignal {
  companyId: string;
  companyName: string;
  statement: string;
  unreviewed: boolean;
  relations: Array<{ relationType: string; value: string }>;
}

export interface NarrativeEvent {
  companyId: string;
  eventDate: string;
}

export interface CompanyNarrative {
  companyId: string;
  companyName: string;
  signalCount: number;
  unreviewedCount: number;
  themes: Array<{ value: string; count: number }>;
  regions: Array<{ value: string; count: number }>;
  regulations: Array<{ value: string; count: number }>;
  eventsByQuarter: Array<{ quarter: string; count: number }>;
}

const LIMIT = 5;

export function buildNarrative(input: { signals: NarrativeSignal[]; events: NarrativeEvent[] }): CompanyNarrative[] {
  const companies = new Map(input.signals.map((signal) => [signal.companyId, signal.companyName]));
  return [...companies].map(([companyId, companyName]) => {
    const signals = input.signals.filter((signal) => signal.companyId === companyId);
    const regulations = new Map<string, { value: string; count: number }>();
    for (const signal of signals) {
      for (const { slug, name } of findRegulations(signal.statement)) {
        const entry = regulations.get(slug) ?? { value: name, count: 0 };
        entry.count += 1;
        regulations.set(slug, entry);
      }
    }
    const quarters = new Map<string, number>();
    for (const event of input.events.filter((item) => item.companyId === companyId)) {
      const quarter = quarterOf(event.eventDate);
      quarters.set(quarter, (quarters.get(quarter) ?? 0) + 1);
    }
    return {
      companyId,
      companyName,
      signalCount: signals.length,
      unreviewedCount: signals.filter((signal) => signal.unreviewed).length,
      themes: topRelationValues(signals, "taxonomy_term", LIMIT),
      regions: topRelationValues(signals, "geography", LIMIT),
      regulations: [...regulations.values()].sort((left, right) => right.count - left.count).slice(0, LIMIT),
      eventsByQuarter: [...quarters].sort(([left], [right]) => left.localeCompare(right)).map(([quarter, count]) => ({ quarter, count })),
    };
  }).sort((left, right) => right.signalCount - left.signalCount);
}
