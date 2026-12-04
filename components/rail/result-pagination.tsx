import { pageHref, type ResultPage } from "../../lib/result-page";
import { Card } from "./primitives";
import { WorkingContextLink as Link } from "./working-context-link";

const pageLink = "inline-flex items-center rounded border border-line px-3 py-1.5 text-sm font-medium text-brand-ink hover:bg-brand-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/**
 * Range text plus Previous/Next, each saying how many items it moves to ("Next 25 files").
 * Render it inside the card that holds the paginated rows (`embedded` drops the outer spacing).
 */
export function ResultPagination({ page, href, pageKey = "page", label, embedded = false, card = false }: {
  page: ResultPage<unknown>;
  href: string;
  pageKey?: string;
  label: string;
  embedded?: boolean;
  /** For a list made of several cards: the pagination is its own card directly under the list. */
  card?: boolean;
}) {
  const start = page.items.length ? page.offset + 1 : 0;
  const end = page.offset + page.items.length;
  const noun = label.toLowerCase();
  const previousCount = Math.min(page.limit, page.offset);
  const nextCount = Math.min(page.limit, page.total - end);
  const bar = (
    <nav aria-label={`${label} pages`} className={`flex flex-wrap items-center gap-3 text-sm text-ink-muted ${embedded ? "border-t border-line pt-3" : card ? "" : "py-3"}`}>
      <span>{label}: {start}–{page.items.length ? end : 0} of {page.total}{page.total > page.items.length ? " · partial results" : ""}</span>
      {page.offset > 0 && !page.items.length ? <Link prefetch={false} href={pageHref(href, pageKey, 0, page.limit)} className={pageLink}>First {noun}</Link> : null}
      {page.offset > 0 ? <Link prefetch={false} href={pageHref(href, pageKey, Math.max(0, page.offset - page.limit), page.limit)} className={pageLink}>← Previous {previousCount} {noun}</Link> : null}
      {end < page.total ? <Link prefetch={false} href={pageHref(href, pageKey, page.offset + page.limit, page.limit)} className={pageLink}>Next {nextCount} {noun} →</Link> : null}
    </nav>
  );
  return card ? <Card>{bar}</Card> : bar;
}
