import { formatEventDate, type CiEvent } from "../../../lib/competitive-intelligence/events";

/**
 * The update thread around one event: the earlier event it updates (a similar claim stored at a
 * different time) and any later events that update it. Nothing renders for an unlinked event.
 */
export function eventThread(event: CiEvent, events: Map<string, CiEvent>) {
  const earlier = event.relatedEventId ? events.get(event.relatedEventId) ?? null : null;
  const later = [...events.values()].filter((other) => other.relatedEventId === event.id).sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  return { earlier, later, linked: Boolean(event.relatedEventId) || later.length > 0 };
}

export function EventThread({ event, events, onPick, unavailable }: { event: CiEvent; events: Map<string, CiEvent>; onPick: (id: string) => void; unavailable?: Set<string> }) {
  const { earlier, later, linked } = eventThread(event, events);
  if (!linked) return null;
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Thread</h3>
      <ul className="space-y-1">
        {event.relatedEventId ? (
          <li className="text-sm">
            <span className="font-medium text-ink">Updates </span>
            {earlier
              ? <button type="button" className="text-brand-ink hover:underline" onClick={() => onPick(earlier.id)}>{formatEventDate(earlier)} · {earlier.description}</button>
              : unavailable?.has(event.relatedEventId)
                ? <span className="text-ink-muted">an earlier event that is not available to you</span>
                : <button type="button" className="text-brand-ink hover:underline" onClick={() => onPick(event.relatedEventId as string)}>an earlier event outside the current view. Open it</button>}
          </li>
        ) : null}
        {later.map((other) => (
          <li key={other.id} className="text-sm">
            <span className="font-medium text-ink">Updated by </span>
            <button type="button" className="text-brand-ink hover:underline" onClick={() => onPick(other.id)}>{formatEventDate(other)} · {other.description}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
