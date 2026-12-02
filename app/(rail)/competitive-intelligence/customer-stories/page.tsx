import type { Metadata } from "next";
import Link from "next/link";
import { WorkingContextLink } from "../../../../components/rail/working-context-link";
import { Pill, PageHeader } from "../../../../components/rail/primitives";
import { Section } from "../../../../components/ui";
import { loadCustomerStories } from "../../../../lib/competitive-intelligence/discovery/stories-server";

export const metadata: Metadata = { title: "Customer stories · Market dossier" };
export const dynamic = "force-dynamic";

const href = (params: Record<string, string | undefined>, returnTo?: string) => {
  const query = new URLSearchParams(Object.entries({ ...params, returnTo }).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return `/competitive-intelligence/customer-stories${query.size ? `?${query}` : ""}`;
};

export default async function CustomerStoriesPage({ searchParams }: { searchParams: Promise<{ company?: string; industry?: string; returnTo?: string }> }) {
  const { company, industry, returnTo } = await searchParams;
  const all = await loadCustomerStories().catch(() => null);

  return (
    <div className="page-stack ci-page">
      <WorkingContextLink back href="/competitive-intelligence/discovery" className="text-sm text-brand-ink underline">← Back to Content discovery</WorkingContextLink>
      <PageHeader
        title="Customer stories"
        description="The stories collected from each company's customer-stories directory: who the customer is, the industry, and the results the story states. Read from the story's own text and not checked, so an industry that is not named shows as not stated."
      />
      {all === null ? <p role="status" className="text-sm text-ink-muted">Content discovery needs a database update before it can show here.</p> : null}
      {all && all.length === 0 ? (
        <p className="text-sm text-ink-muted">No company has a customer-stories directory yet. Find one in <WorkingContextLink href="/competitive-intelligence/discovery" className="text-brand-ink underline">Content discovery</WorkingContextLink>.</p>
      ) : null}
      {all && all.length > 1 ? (
        <nav aria-label="Companies" className="flex flex-wrap gap-2 text-sm">
          <Link prefetch={false} href={href({ industry }, returnTo)} aria-current={!company ? "true" : undefined} className={!company ? "font-medium underline" : "text-brand-ink underline"}>All companies</Link>
          {all.map((item) => <Link prefetch={false} key={item.companyId} href={href({ company: item.companyId, industry }, returnTo)} aria-current={company === item.companyId ? "true" : undefined} className={company === item.companyId ? "font-medium underline" : "text-brand-ink underline"}>{item.companyName} ({item.summary.count})</Link>)}
        </nav>
      ) : null}
      {(all ?? []).filter((item) => !company || item.companyId === company).map((item) => {
        const shown = item.stories.filter((story) => !industry || (industry === "none" ? !story.facts.industry : story.facts.industry === industry));
        return (
          <Section key={item.companyId} title={item.companyName} description={item.directoryUrl ?? undefined}>
            <p className="text-sm">
              <strong>{item.summary.count}</strong> {item.summary.count === 1 ? "story" : "stories"} collected
              {item.summary.count ? `: ${item.summary.withResults} state a result, ${item.summary.withIndustry} name an industry.` : ". The directory was confirmed but nothing has been collected yet; it is tried again monthly."}
            </p>
            {item.summary.industries.length ? (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-xs" aria-label="Industries">
                <Link prefetch={false} href={href({ company: item.companyId }, returnTo)} className={!industry ? "font-medium underline" : "underline"}>All</Link>
                {item.summary.industries.map((entry) => <Link prefetch={false} key={entry.label} href={href({ company: item.companyId, industry: entry.label }, returnTo)}><Pill tone={industry === entry.label ? "info" : "neutral"}>{entry.label} · {entry.count}</Pill></Link>)}
                {item.summary.count > item.summary.withIndustry ? <Link prefetch={false} href={href({ company: item.companyId, industry: "none" }, returnTo)}><Pill tone={industry === "none" ? "info" : "neutral"}>Not stated · {item.summary.count - item.summary.withIndustry}</Pill></Link> : null}
              </p>
            ) : null}
            {item.summary.years.length ? <p className="mt-1 text-xs text-ink-muted">By year: {item.summary.years.map((entry) => `${entry.year} (${entry.count})`).join(", ")}</p> : null}
            {shown.length ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Customer stories for {item.companyName}</caption>
                  <thead><tr className="text-xs text-ink-muted"><th scope="col" className="py-1 pr-3">Customer</th><th scope="col" className="py-1 pr-3">Industry</th><th scope="col" className="py-1 pr-3">Results the story states</th><th scope="col" className="py-1 pr-3">Date</th></tr></thead>
                  <tbody>
                    {shown.map((story) => (
                      <tr key={story.evidenceId} className="border-t border-line align-top">
                        <td className="py-2 pr-3"><Link prefetch={false} href={`/competitive-intelligence/evidence/${story.evidenceId}`} className="font-medium text-brand-ink underline">{story.facts.customer ?? story.title}</Link>{story.facts.customer ? <div className="text-xs text-ink-muted">{story.title}</div> : <div className="text-xs text-ink-muted">Customer not named in the address or title</div>}</td>
                        <td className="py-2 pr-3">{story.facts.industry ?? <span className="text-ink-muted">Not stated</span>}{story.facts.industryEvidence.length ? <div className="text-xs text-ink-muted">from “{story.facts.industryEvidence.join("”, “")}”</div> : null}</td>
                        <td className="py-2 pr-3">{story.facts.results.length ? <ul className="grid gap-1">{story.facts.results.map((result) => <li key={result}>{result}</li>)}</ul> : <span className="text-ink-muted">No figure stated</span>}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-ink-muted">{story.publishedAt ? story.publishedAt.slice(0, 10) : "No date"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : item.summary.count ? <p className="mt-3 text-sm text-ink-muted">No stories match this industry.</p> : null}
          </Section>
        );
      })}
    </div>
  );
}
