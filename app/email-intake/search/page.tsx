import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EmailList } from "../../../components/email-intake-ui";
import { PageHeader, Section } from "../../../components/ui";
import { getSupabaseEmailIntakeRepository } from "../../../lib/email-intake/supabase-repository";
import type { EmailIntakeStatus } from "../../../lib/email-intake/types";

export const metadata: Metadata = { title: "Evidence · Email Intake" };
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
      <PageHeader eyebrow="Email Intake · Evidence" title="Find traceable email evidence" description="Search the preserved source and your commentary separately. Every result returns to its owner-scoped source record and provenance." />
      <Section title="Search evidence" description={`${emails.length} matching source${emails.length === 1 ? "" : "s"}`}>
        <form className="email-search-form" method="get">
          <label className="search-field"><span aria-hidden="true">⌕</span><input name="q" defaultValue={query} placeholder="Search subject, sender, source body, or note" /></label>
          <select name="status" defaultValue={status ?? ""} aria-label="Filter by parsing status"><option value="">All states</option><option value="processed">Processed</option><option value="needs_review">Needs review</option><option value="duplicate">Duplicate</option><option value="quarantined">Quarantined</option><option value="failed">Failed</option></select>
          <select name="minConfidence" defaultValue={minConfidence?.toString() ?? ""} aria-label="Minimum confidence"><option value="">Any confidence</option><option value="0.9">90%+</option><option value="0.7">70%+</option><option value="0.4">40%+</option></select>
          <label className="email-checkbox"><input type="checkbox" name="note" value="1" defaultChecked={notePresent} />Has note</label>
          <button className="button primary" type="submit">Search</button>
        </form>
      </Section>
      <Section title="Evidence sources" description="Transparent keyword matching in this single-user release">
        <EmailList emails={emails} emptyTitle="No evidence sources match" emptyCopy="Adjust the query or filters. Cross-source semantic retrieval remains a later evidence-workflow milestone." />
      </Section>
    </div>
  );
}
