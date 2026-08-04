import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EmailList } from "../../../components/email-intake-ui";
import { PageHeader, Section } from "../../../components/ui";
import { getSupabaseEmailIntakeRepository } from "../../../lib/email-intake/supabase-repository";
import type { EmailIntakeStatus } from "../../../lib/email-intake/types";

export const metadata: Metadata = { title: "Search · Email Intake" };
export const dynamic = "force-dynamic";

const statuses = new Set<EmailIntakeStatus>(["processed", "needs_review", "quarantined", "duplicate", "failed"]);

export default async function EmailSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : "";
  const rawStatus = typeof params.status === "string" ? params.status : "";
  const status = statuses.has(rawStatus as EmailIntakeStatus) ? rawStatus as EmailIntakeStatus : undefined;
  const minConfidence = typeof params.minConfidence === "string" && params.minConfidence
    ? Math.max(0, Math.min(1, Number(params.minConfidence)))
    : undefined;
  const notePresent = params.note === "1";
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const emails = await repository.listEmails({ query, status, minConfidence, notePresent });
  return (
    <div className="page-stack email-intake-page">
      <PageHeader eyebrow="Email Intake · Retrieval" title="Search source and commentary separately" description="Keyword retrieval identifies whether a match came from the original email, subject, or your forwarding note." />
      <Section title="Search and filter" description={`${emails.length} matching email${emails.length === 1 ? "" : "s"}`}>
        <form className="email-search-form" method="get">
          <label className="search-field"><span aria-hidden="true">⌕</span><input name="q" defaultValue={query} placeholder="Search subject, sender, source body, or note" /></label>
          <select name="status" defaultValue={status ?? ""} aria-label="Filter by parsing status"><option value="">All states</option><option value="processed">Processed</option><option value="needs_review">Needs review</option><option value="duplicate">Duplicate</option><option value="quarantined">Quarantined</option><option value="failed">Failed</option></select>
          <select name="minConfidence" defaultValue={minConfidence?.toString() ?? ""} aria-label="Minimum confidence"><option value="">Any confidence</option><option value="0.9">90%+</option><option value="0.7">70%+</option><option value="0.4">40%+</option></select>
          <label className="email-checkbox"><input type="checkbox" name="note" value="1" defaultChecked={notePresent} />Has note</label>
          <button className="button primary" type="submit">Search</button>
        </form>
      </Section>
      <Section title="Results" description="Transparent keyword matching in this release">
        <EmailList emails={emails} emptyTitle="No emails match" emptyCopy="Adjust the query or filters. Semantic retrieval is listed in the next-phase enablement plan." />
      </Section>
    </div>
  );
}
