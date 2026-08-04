import type { Metadata } from "next";
import Link from "next/link";
import { Badge, PageHeader, Section } from "../../../components/ui";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  AddVerifiedAddressForm,
  CaptureAddressManager,
  VerifiedAddressRowActions,
} from "@/components/email-intake-settings-actions";
import { formatCaptureAddress } from "@/supabase/functions/_shared/capture-address";

export const metadata: Metadata = { title: "Settings · Email Intake" };

const CAPTURE_DOMAIN = process.env.POSTMARK_CAPTURE_DOMAIN
  ?? process.env.POSTMARK_INBOUND_DOMAIN
  ?? "inbound.pmm.zone";
const CAPTURE_SUFFIX = process.env.POSTMARK_CAPTURE_SUFFIX ?? "hi";

const VERIFICATION_MESSAGES: Record<string, { tone: "positive" | "warning" | "danger"; text: string }> = {
  success: { tone: "positive", text: "Address verified — it can now forward email into Email Intake." },
  invalid: { tone: "danger", text: "That verification link is invalid." },
  expired: { tone: "warning", text: "That verification link expired. Request a new one below." },
  already_used: { tone: "warning", text: "That verification link was already used." },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function EmailIntakeSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const verification = typeof params.verification === "string" ? VERIFICATION_MESSAGES[params.verification] : undefined;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="page-stack email-intake-page">
        <PageHeader
          eyebrow="Email Intake · Settings"
          title="Sign in to manage your inbound address"
          description="Your personal capture address and approved senders are private to your account."
        />
        <Section title="Sign in required" description="No settings are visible until you're authenticated">
          <Link className="button primary" href="/email-intake/sign-in">
            Sign in
          </Link>
        </Section>
      </div>
    );
  }

  const [{ data: activeHandle }, { data: addresses }] = await Promise.all([
    supabase
      .from("ei_capture_handles")
      .select("id, handle, created_at")
      .eq("status", "active")
      .maybeSingle(),
    supabase
      .from("ei_verified_email_addresses")
      .select("id, email_raw, is_verified, disabled_at, created_at")
      .is("disabled_at", null)
      .order("created_at", { ascending: false }),
  ]);

  return (
    <div className="page-stack email-intake-page">
      <PageHeader
        eyebrow="Email Intake · Settings"
        title="Choose what lands in your content inbox"
        description="Use your personal capture address, then approve the people who are allowed to forward content into your account."
      />
      {verification ? (
        <div className={`email-settings-callout tone-${verification.tone}`}>
          <p>{verification.text}</p>
        </div>
      ) : null}
      <div className="email-settings-grid">
        <Section
          title="Your personal inbox for content"
          description="Give this address to yourself or teammates. Anything forwarded here becomes searchable, traceable evidence — nothing is shared outside your account."
        >
          <CaptureAddressManager
            initialHandle={activeHandle?.handle ?? null}
            initialAddress={activeHandle
              ? formatCaptureAddress(activeHandle.handle, CAPTURE_SUFFIX, CAPTURE_DOMAIN)
              : null}
            captureDomain={CAPTURE_DOMAIN}
            captureSuffix={CAPTURE_SUFFIX}
          />
        </Section>
        <Section title="Who can see what you send here" description="A quick summary of what's private and what isn't.">
          <div className="email-setting-state">
            <Badge tone="positive">Private to your account</Badge>
            <ul className="email-privacy-list">
              <li>Only people you explicitly verify below can forward mail that gets kept — anyone else&apos;s mail is quarantined and never processed.</li>
              <li>Everything you send is visible only to your own account. No other PMM OS user, and no one outside your organization, can read it.</li>
              <li>Attachments are checked by file type before they&apos;re stored — PDFs, plain text, and common images are accepted; executable or script-bearing files are rejected automatically.</li>
            </ul>
          </div>
        </Section>
      </div>
      <Section title="Verified forwarding addresses" description="Only mail from these addresses is preserved instead of quarantined">
        {addresses && addresses.length > 0 ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>Address</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {addresses.map((address) => (
                <tr key={address.id}>
                  <td>{address.email_raw}</td>
                  <td>
                    {address.is_verified ? <Badge tone="positive">Verified</Badge> : <Badge tone="warning">Pending verification</Badge>}
                  </td>
                  <td>
                    <VerifiedAddressRowActions addressId={address.id} isVerified={address.is_verified} isDisabled={Boolean(address.disabled_at)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No verified addresses yet.</p>
        )}
        <AddVerifiedAddressForm />
      </Section>
      <div className="email-settings-callout">
        <div>
          <strong>Full implementation roadmap</strong>
          <p>Release notes include every remaining product, platform, privacy, search, and launch step.</p>
        </div>
        <Link className="button primary" href="/email-intake/release-notes">
          Open release notes
        </Link>
      </div>
    </div>
  );
}
