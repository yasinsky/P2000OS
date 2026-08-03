import type { Metadata } from "next";
import Link from "next/link";
import { Badge, PageHeader, Section } from "../../../components/ui";

export const metadata: Metadata = { title: "Settings · Email Intake" };

export default function EmailIntakeSettingsPage() {
  return (
    <div className="page-stack email-intake-page">
      <PageHeader eyebrow="Email Intake · Settings" title="Enable automated inbound in controlled phases" description="The private manual path is available now. External delivery remains visibly disabled until identity, storage, queue, and webhook controls are configured together." />
      <div className="email-settings-grid">
        <Section title="Capture address" description="Postmark inbound is not enabled in this release"><div className="email-setting-state"><Badge tone="warning">Manual only</Badge><code>capture+USER_TOKEN@inbound.example.com</code><p>Do not forward production email to this placeholder. Use manual capture while the Supabase/Postmark path is configured.</p></div></Section>
        <Section title="Workspace boundary" description="Current release security model"><div className="email-setting-state"><Badge tone="positive">Private Sites access</Badge><p>UI, source downloads, and mutations inherit the private PMM OS access policy. App-owned Supabase Auth and row-level tenant isolation are a required gate before external inbound.</p></div></Section>
      </div>
      <Section title="Actions required to enable the next phase" description="Complete these as one security and reliability milestone">
        <ol className="email-enable-list"><li><strong>Create the Supabase project and environments.</strong><span>Enable Auth, PostgreSQL, pgvector, Queues/pgmq, and private Storage buckets.</span></li><li><strong>Apply the tenant-owned PostgreSQL schema and RLS policies.</strong><span>Prove cross-user isolation for records and every source object before accepting mail.</span></li><li><strong>Configure Postmark Inbound.</strong><span>Create the inbound stream/domain, enable RawEmail, add DNS, and store the webhook secret only in server runtime configuration.</span></li><li><strong>Deploy source-first Edge Functions.</strong><span>Persist raw MIME and payload artifacts before acknowledging Postmark, then enqueue bounded background processing.</span></li><li><strong>Connect PMM OS to Supabase Auth.</strong><span>Issue hashed inbound tokens, verify forwarding addresses, and quarantine unverified senders.</span></li><li><strong>Run fixture and retry acceptance tests.</strong><span>Verify Gmail, Apple Mail, Outlook, malicious HTML, duplicates, retries, signed links, and tenant isolation.</span></li></ol>
      </Section>
      <div className="email-settings-callout"><div><strong>Full implementation roadmap</strong><p>Release notes include every remaining product, platform, privacy, search, and launch step.</p></div><Link className="button primary" href="/email-intake/release-notes">Open release notes</Link></div>
    </div>
  );
}
