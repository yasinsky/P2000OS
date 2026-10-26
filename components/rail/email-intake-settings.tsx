import type { ReactNode } from "react";
import {
  AddVerifiedAddressForm,
  CaptureAddressManager,
  GuideEmailButton,
  VerifiedAddressRowActions,
} from "../email-intake-settings-actions";
import { formatCaptureAddress } from "../../supabase/functions/_shared/capture-address";
import { SESSION_UNAVAILABLE_MESSAGE } from "../../lib/supabase/server";
import type { IntakeSettings } from "../../lib/email-intake/settings";
import { SettingsRetry } from "../settings-retry";
import { ButtonLink, Card, Pill, type PillTone } from "./primitives";

const CAPTURE_DOMAIN = process.env.POSTMARK_CAPTURE_DOMAIN ?? process.env.POSTMARK_INBOUND_DOMAIN ?? "inbound.pmm.zone";
const CAPTURE_SUFFIX = process.env.POSTMARK_CAPTURE_SUFFIX ?? "hi";

const VERIFICATION_MESSAGES: Record<string, { tone: PillTone; text: string }> = {
  success: { tone: "success", text: "Address verified — it can now forward email to your private capture inbox. Review received emails in Dataset Files before adding them to the dataset." },
  invalid: { tone: "danger", text: "That verification link is invalid." },
  expired: { tone: "warning", text: "That verification link expired. Request a new one below." },
  already_used: { tone: "warning", text: "That verification link was already used." },
};

export type { VerifiedAddress } from "../../lib/email-intake/settings";
type Props = { verification?: string } & IntakeSettings;

function Unavailable({ children }: { children: ReactNode }) {
  return <div><p role="status" className="text-sm text-warning">{children} Existing settings have not been changed.</p><SettingsRetry /></div>;
}

function Step({ number, title, description, children }: { number: number; title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-medium text-brand-ink">{number}</span>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 className="text-sm font-medium text-ink">{title}</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{description}</p>
          </div>
          {children}
        </div>
      </div>
    </Card>
  );
}

export function EmailIntakeSettings(props: Props) {
  const notice = props.verification ? VERIFICATION_MESSAGES[props.verification] : undefined;
  if (props.unavailableReason) {
    return (
      <Card title="Capture address unavailable">
        <p className="text-sm text-ink-muted">{SESSION_UNAVAILABLE_MESSAGE[props.unavailableReason]}</p>
        <p className="mt-2 text-sm text-ink-muted">You are already signed in through Cloudflare Access; no separate sign-in is needed.</p>
        <SettingsRetry />
        <div className="mt-3"><ButtonLink href="/dataset?tab=files#captured-emails" variant="outlined">Review received emails in Dataset Files</ButtonLink></div>
      </Card>
    );
  }
  const { handle, guide } = props;
  const addresses = props.addresses.available ? props.addresses.value : [];
  const verifiedEmails = addresses.filter((address) => address.is_verified).map((address) => address.email_raw);
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-ink-muted">Four short steps: verify a sender, get your alias, optionally allow-list more senders, and you&apos;re done.</p>
      {notice ? <p role="status" className={`rounded-lg px-3 py-2 text-sm ${notice.tone === "success" ? "bg-success-tint text-success" : notice.tone === "danger" ? "bg-danger-tint text-danger" : "bg-warning-tint text-warning"}`}>{notice.text}</p> : null}

      <Step number={1} title="Verify your senders" description="Prove you own the addresses you'll forward from. We'll email a secret link to confirm each one.">
        {!props.addresses.available ? <Unavailable>Verified senders could not be loaded. Adding senders is unavailable until this read succeeds.</Unavailable> : addresses.length ? (
          <ul className="divide-y divide-line">
            {addresses.map((address) => (
              <li key={address.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="min-w-0 break-all text-sm text-ink">{address.email_raw}</span>
                <div className="flex flex-wrap items-center gap-3">
                  <Pill tone={address.is_verified ? "success" : "warning"}>{address.is_verified ? "Verified" : "Pending verification"}</Pill>
                  <VerifiedAddressRowActions addressId={address.id} email={address.email_raw} isVerified={address.is_verified} isDisabled={Boolean(address.disabled_at)} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="text-sm text-ink-muted">Add the address you&apos;ll forward evidence from most often.</p>
            <AddVerifiedAddressForm />
          </>
        )}
      </Step>

      <Step number={2} title="Your alias" description={verifiedEmails.length ? "Verified forwards arrive in your private capture inbox. Review them in Dataset Files before copying their text into app evidence." : "You can choose this before or after verifying a sender — both steps are independent."}>
        {handle.available ? <CaptureAddressManager
          key={handle.value ?? "unconfigured"}
          initialHandle={handle.value}
          initialAddress={handle.value ? formatCaptureAddress(handle.value, CAPTURE_SUFFIX, CAPTURE_DOMAIN) : null}
          captureDomain={CAPTURE_DOMAIN}
          captureSuffix={CAPTURE_SUFFIX}
        /> : <Unavailable>Your capture alias could not be loaded. Choosing or changing it is unavailable until this read succeeds.</Unavailable>}
      </Step>

      {addresses.length ? (
        <Step number={3} title="Add more addresses (optional)" description="Add a work email or any other inbox you forward competitor newsletters from. Each shows its status in step 1.">
          <AddVerifiedAddressForm />
        </Step>
      ) : null}

      <Step number={4} title="Done" description="Get a short guide emailed to every verified address, or save your address to your contacts.">
        <div className="flex flex-wrap items-center gap-2">
          {!props.addresses.available || !guide.available
            ? <Unavailable>Guide recipients or delivery status could not be loaded. Sending is unavailable until these reads succeed.</Unavailable>
            : <GuideEmailButton key={JSON.stringify([verifiedEmails, guide.value])} initialDeliveries={guide.value} verifiedEmails={verifiedEmails} />}
          {handle.available && handle.value ? <a className="button secondary" href="/api/v1/email-intake/settings/vcard" download>Save to address book</a> : null}
        </div>
      </Step>

      <Card title="Who can see what you send here">
        <div className="space-y-3">
          <Pill tone="success">Capture inbox: private to your account</Pill>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-muted">
            <li>Only verified addresses can forward mail that gets kept — anyone else&apos;s mail is quarantined and never processed.</li>
            <li>Raw captured emails stay private to your account. In Dataset Files, you can explicitly confirm copying reviewed text and metadata into the app dataset, where people with access to this app can read it in evidence, statements and search. Company matching alone does not import it.</li>
            <li>Attachments are checked by file type before they&apos;re stored — PDFs, plain text, and common images are accepted; executable or script-bearing files are rejected automatically.</li>
            <li>Analysis, when explicitly run, sends that email&apos;s content to the configured AI provider under its standard API Terms of Service — there is no enterprise data-processing agreement in place. This is appropriate for personal, non-commercial use only; revisit before any commercial use.</li>
          </ul>
        </div>
        <div className="mt-3"><ButtonLink href="/dataset?tab=files#captured-emails" variant="outlined">Review received emails in Dataset Files</ButtonLink></div>
      </Card>

      <div><ButtonLink href="/email-intake/release-notes" variant="text">Email Intake release notes ↗</ButtonLink></div>
    </div>
  );
}
