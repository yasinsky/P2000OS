import Link from "next/link";
import { formatEventDate } from "../../lib/competitive-intelligence/events";
import type { RegulatoryConnections } from "../../lib/competitive-intelligence/regulatory-connections";
import { Unavailable } from "./primitives";

export function RegulatoryKnowledgeLinks({ evidenceId, companyId, connections, scope }: { evidenceId: string; companyId: string; connections: RegulatoryConnections | null; scope?: string }) {
  const source = encodeURIComponent(evidenceId);
  const company = encodeURIComponent(companyId);
  const selection = scope ? `&scope=${encodeURIComponent(scope)}` : "";
  return <section aria-label="Connected regulatory knowledge" className="space-y-2 rounded-lg border border-line p-3">
    <h3 className="text-sm font-medium">Connected regulatory knowledge</h3>
    <p className="text-xs text-ink-muted">The same captured source, not a copy. Statements are exact excerpts; Signals and Timeline events require their own review. New, assessed or archived triage never accepts a date or establishes company applicability.</p>
    <div className="flex flex-wrap gap-x-3 gap-y-2 text-sm text-brand-ink">
      <Link prefetch={false} className="underline" href={`/dataset?tab=regulators&update=${source}&showArchived=1${selection}`}>Dataset update / triage</Link>
      <Link prefetch={false} className="underline" href={`/competitive-intelligence/evidence/${source}${scope ? `?scope=${encodeURIComponent(scope)}` : ""}`}>Preserved evidence</Link>
      <Link prefetch={false} className="underline" href={`/exploration?tab=statements&evidence=${source}&market=1${selection}`}>Read Statements / find Timeline candidates</Link>
      <Link prefetch={false} className="underline" href={`/exploration?tab=signals&evidence=${source}&market=1${selection}`}>Supported Signals</Link>
      <Link prefetch={false} className="underline" href={`/context?tab=timeline&source=${source}&market=1${selection}`}>Source-linked Timeline</Link>
    </div>
    {connections ? <>
      <p className="text-xs">{connections.statementCount} eligible Statements · {connections.signals.length} accepted Signals (up to 100 shown) · {connections.events.filter((event) => event.state === "accepted").length} accepted events · {connections.events.filter((event) => event.state === "proposed").length} proposed events</p>
      {!connections.statementCount ? <p className="text-xs text-ink-muted">No eligible excerpt text. Check the preserved source, archive/duplicate state or dismissed Statements before reading.</p> : null}
      {connections.signals.length ? <ul className="space-y-1 text-xs">{connections.signals.map((signal) => <li key={signal.id}><Link prefetch={false} className="text-brand-ink underline" href={`/exploration?tab=signals&signal=${encodeURIComponent(signal.id)}&market=1${selection}#signal-${encodeURIComponent(signal.id)}`}>{signal.statement}</Link></li>)}</ul> : null}
      {connections.events.length ? <ul className="space-y-1 text-xs">{connections.events.map((event) => <li key={event.id}>
        {event.state === "rejected" ? <span>{event.description} · {formatEventDate(event)} · rejected, not on Timeline</span> : <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline&market=1${selection}&event=${encodeURIComponent(event.id)}${event.state === "proposed" ? "&state=all" : ""}${event.companyArchived ? "&showArchived=1" : ""}`}>{event.description} · {formatEventDate(event)} · {event.state}{event.companyArchived ? " · archived regulator history" : ""}</Link>}
        {event.state === "proposed" && event.operationId ? <> · <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/companies/${company}?event=${encodeURIComponent(event.operationId)}#profile-review`}>Review proposal</Link></> : null}
      </li>)}</ul> : null}
    </> : <Unavailable what="Connected regulatory knowledge" />}
  </section>;
}
