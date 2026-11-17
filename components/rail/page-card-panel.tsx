import { Pill } from "./primitives";
import { Section } from "../ui";
import type { SavedCard } from "../../lib/competitive-intelligence/page-card-repository";

/**
 * What a stored page is, in one panel: its type and purpose, the points it makes (each tied to
 * text on the page), figures, dates, and where its calls to action lead. Written once per
 * page by the page-card step; the stored text is always the source of truth.
 */
const label = (value: string) => value.replaceAll("_", " ");

export function PageCardPanel({ saved }: { saved: SavedCard }) {
  const card = saved.card;
  if (!card) return null;
  return (
    <Section
      title="What this page is"
      description="A short reading of the stored page. Every point below is tied to text that is on it; items the page did not support were left out."
      action={<Pill tone="info">{label(card.pageType)}</Pill>}
    >
      <div className="space-y-4 text-sm">
        <div>
          <p className="font-medium text-ink">{card.purpose}</p>
          {card.reader ? <p className="mt-0.5 text-xs text-ink-muted">For: {card.reader}</p> : null}
        </div>
        <p className="text-ink">{card.summary}</p>
        {card.takeaway ? <p className="rounded-lg bg-subtle px-3 py-2 text-ink"><span className="text-xs font-medium uppercase tracking-wide text-ink-muted">Takeaway · </span>{card.takeaway}</p> : null}

        {card.keyPoints.length ? (
          <section aria-label="Key points">
            <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">Key points</h3>
            <ul className="list-disc space-y-1 pl-5 text-ink">
              {card.keyPoints.map((point) => <li key={point.point}>{point.point}</li>)}
            </ul>
          </section>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {card.figures.length ? (
            <section aria-label="Figures">
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">Figures</h3>
              <ul className="space-y-1">
                {card.figures.map((figure) => <li key={`${figure.value}-${figure.what}`}><strong>{figure.value}{figure.unit ? ` ${figure.unit}` : ""}</strong> <span className="text-ink-muted">{figure.what}</span></li>)}
              </ul>
            </section>
          ) : null}
          {card.dates.length ? (
            <section aria-label="Dates">
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">Dates</h3>
              <ul className="space-y-1">
                {card.dates.map((date) => <li key={`${date.iso}-${date.meaning}`}><strong>{date.iso}</strong> <span className="text-ink-muted">{date.meaning}</span></li>)}
              </ul>
            </section>
          ) : null}
        </div>

        {card.ctas.length ? (
          <section aria-label="Calls to action">
            <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-muted">Calls to action</h3>
            <ul className="space-y-1">
              {card.ctas.map((cta) => (
                <li key={`${cta.label}-${cta.href}`} className="flex flex-wrap items-baseline gap-x-2">
                  <a className="text-brand-ink hover:underline" href={cta.href} target="_blank" rel="noreferrer">{cta.label} ↗</a>
                  <span className="text-xs text-ink-muted">{cta.intent}{cta.leadsTo ? ` · leads to a ${label(cta.leadsTo)}` : ""}{cta.internal === false ? " · external" : ""}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {card.topics.length ? <div className="flex flex-wrap gap-1.5" aria-label="Topics">{card.topics.map((topic) => <Pill key={topic}>{topic}</Pill>)}</div> : null}
        {saved.dropped.length ? <p className="text-xs text-ink-muted">{saved.dropped.length} item{saved.dropped.length === 1 ? "" : "s"} the page did not support {saved.dropped.length === 1 ? "was" : "were"} left out.</p> : null}
      </div>
    </Section>
  );
}
