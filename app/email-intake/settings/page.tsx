import type { Metadata } from "next";
import Link from "next/link";
import { Badge, PageHeader, Section } from "../../../components/ui";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  AddVerifiedAddressForm,
  GenerateInboundTokenButton,
  VerifiedAddressRowActions,
} from "@/components/email-intake-settings-actions";

export const metadata: Metadata = { title: "Settings · Email Intake" };

const INBOUND_DOMAIN = process.env.POSTMARK_INBOUND_DOMAIN ?? "inbound.pmm.zone";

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
          description="Tokens and verified forwarding addresses are scoped to your account."
        />
        <Section title="Sign in required" description="No settings are visible until you're authenticated">
          <Link className="button primary" href="/email-intake/sign-in">
            Sign in
          </Link>
        </Section>
      </div>
    );
  }

  const [{ data: activeToken }, { data: addresses }] = await Promise.all([
    supabase
      .from("ei_inbound_tokens")
      .select("id, token_hint, created_at")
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
        title="Manage your inbound address and verified senders"
        description="Generate the token used in your forwarding address, then verify each sender allowed to forward mail into Email Intake."
      />
      {verification ? (
        <div className={`email-settings-callout tone-${verification.tone}`}>
          <p>{verification.text}</p>
        </div>
      ) : null}
      <div className="email-settings-grid">
        <Section title="Inbound token" description="Used as capture+TOKEN@... in your forwarding address">
          {activeToken ? (
            <div className="email-setting-state">
              <Badge tone="positive">Active</Badge>
              <p>
                Current token ends in <code>{activeToken.token_hint}</code>
              </p>
            </div>
          ) : (
            <div className="email-setting-state">
              <Badge tone="warning">No active token</Badge>
            </div>
          )}
          <GenerateInboundTokenButton hasToken={Boolean(activeToken)} inboundDomain={INBOUND_DOMAIN} />
        </Section>
        <Section title="Workspace boundary" description="Current release security model">
          <div className="email-setting-state">
            <Badge tone="positive">Supabase Auth + row-level security</Badge>
            <p>Your tokens, addresses, and captured email are scoped to your account only.</p>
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
