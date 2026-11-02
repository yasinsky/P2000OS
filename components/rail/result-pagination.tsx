import { pageHref, type ResultPage } from "../../lib/result-page";
import { WorkingContextLink as Link } from "./working-context-link";

export function ResultPagination({ page, href, pageKey = "page", label }: {
  page: ResultPage<unknown>;
  href: string;
  pageKey?: string;
  label: string;
}) {
  const start = page.items.length ? page.offset + 1 : 0;
  const end = page.offset + page.items.length;
  return (
    <nav aria-label={`${label} pages`} className="flex flex-wrap items-center gap-3 py-3 text-sm text-ink-muted">
      <span>{label}: {start}–{page.items.length ? end : 0} of {page.total}{page.total > page.items.length ? " · partial results" : ""}</span>
      {page.offset > 0 && !page.items.length ? <Link prefetch={false} href={pageHref(href, pageKey, 0, page.limit)} className="text-brand-ink underline">First {label.toLowerCase()}</Link> : null}
      {page.offset > 0 ? <Link prefetch={false} href={pageHref(href, pageKey, Math.max(0, page.offset - page.limit), page.limit)} className="text-brand-ink underline">Previous {label.toLowerCase()}</Link> : null}
      {end < page.total ? <Link prefetch={false} href={pageHref(href, pageKey, page.offset + page.limit, page.limit)} className="text-brand-ink underline">Next {label.toLowerCase()}</Link> : null}
    </nav>
  );
}
