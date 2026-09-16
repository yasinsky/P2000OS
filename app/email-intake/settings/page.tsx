import type { Metadata } from "next";
import Link from "next/link";
import { Badge, PageHeader, Section } from "../../../components/ui";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  AddVerifiedAddressForm,
  CaptureAddressManager,
  GuideEmailButton,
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
type VerifiedAddress = { id: string; email_raw: string; is_verified: boolean; disabled_at: string | null; created_at: string };

function AddressTable({ addresses }: { addresses: VerifiedAddress[] }) {
  if (!addresses.length) return <p>No addresses yet.</p>;
  return (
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
            <td>{address.is_verified ? <Badge tone="positive">Verified</Badge> : <Badge tone="warning">Pending verification</Badge>}</td>
            <td>
              <VerifiedAddressRowActions addressId={address.id} isVerified={address.is_verified} isDisabled={Boolean(address.disabled_at)} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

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

  const [{ data: activeHandle }, { data: addresses }, { data: guideSent }] = await Promise.all([
    supabase
      .from("ei_capture_handles")
      .select("id, handle, created_at")
      .eq("status", "active")
      .maybeSingle(),
    supabase
      .from("ei_verified_email_addresses")
      .select("id, email_raw, is_verified, disabled_at, created_at")
      .is("disabled_at", null)
      .order("created_at", { ascending: true })
      .returns<VerifiedAddress[]>(),
    supabase
      .from("ei_lifecycle_emails")
      .select("id")
      .eq("email_type", "manual_guide_request")
      .maybeSingle(),
  ]);

  const enabledAddresses = addresses ?? [];
  const hasAnyVerified = enabledAddresses.some((address) => address.is_verified);
  const verifiedEmails = enabledAddresses.filter((address) => address.is_verified).map((address) => address.email_raw);

  return (
    <div className="page-stack email-intake-page">
      <PageHeader
        eyebrow="Email Intake · Settings"
        title="Set up your personal capture address"
        description="Four short steps: verify a sender, get your alias, optionally allow-list more senders, and you're done."
      />
      {verification ? (
        <div className={`email-settings-callout tone-${verification.tone}`}>
          <p>{verification.text}</p>
        </div>
      ) : null}

      <div className="email-onboarding-steps">
        <Section
          className="email-onboarding-step"
          title="1 · Verify your senders"
          description="Prove you own the addresses you'll forward from. We'll email a secret link to confirm each one — its status updates here the moment it's approved."
        >
          {enabledAddresses.length ? (
            <AddressTable addresses={enabledAddresses} />
          ) : (
            <p>Add the address you&apos;ll forward evidence from most often.</p>
          )}
          {!enabledAddresses.length ? <AddVerifiedAddressForm /> : null}
        </Section>

        <Section
          className="email-onboarding-step"
          title="2 · Your alias"
          description={hasAnyVerified
            ? "Anything forwarded here becomes searchable, traceable evidence."
            : "You can choose this before or after verifying a sender — both steps are independent."}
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

        <Section
          className="email-onboarding-step optional"
          title="3 · Add more addresses (optional)"
          description="Add a work email, or any other inbox you use to forward competitor newsletters undercover. Each one shows its verification status in step 1 above."
        >
          <AddVerifiedAddressForm />
        </Section>

        <Section
          className="email-onboarding-step"
          title="4 · Done"
          description="Get a short guide emailed to every verified address, or save your address to your contacts."
        >
          <div className="email-settings-grid">
            <GuideEmailButton alreadySent={Boolean(guideSent)} verifiedEmails={verifiedEmails} />
            <a className="button secondary" href="/api/v1/email-intake/settings/vcard" download>
              Save to address book
            </a>
          </div>
        </Section>
      </div>

      <Section title="Who can see what you send here" description="A quick summary of what's private and what isn't.">
        <div className="email-setting-state">
          <Badge tone="positive">Private to your account</Badge>
          <ul className="email-privacy-list">
            <li>Only verified addresses can forward mail that gets kept — anyone else&apos;s mail is quarantined and never processed.</li>
            <li>Everything you send is visible only to your own account. No other PMM OS user, and no one outside your organization, can read it.</li>
            <li>Attachments are checked by file type before they&apos;re stored — PDFs, plain text, and common images are accepted; executable or script-bearing files are rejected automatically.</li>
            <li>Competitive-intelligence analysis, when explicitly run, sends that email&apos;s content to the configured AI provider under its standard API Terms of Service — there is no enterprise data-processing agreement in place. This is appropriate for personal, non-commercial use only; revisit before any commercial use.</li>
          </ul>
        </div>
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
