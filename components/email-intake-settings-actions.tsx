"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { z } from "zod";
import type { GuideDelivery, GuideDeliveryResult } from "../lib/email-intake/guide-delivery";
import { normalizeEmail } from "../lib/email-intake/address";
import { SettingsRetry } from "./settings-retry";
import {
  captureHandleFormatError,
  formatCaptureAddress,
} from "@/supabase/functions/_shared/capture-address";

export function CaptureAddressManager({
  initialHandle,
  initialAddress,
  captureDomain,
  captureSuffix,
}: {
  initialHandle: string | null;
  initialAddress: string | null;
  captureDomain: string;
  captureSuffix: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [current, setCurrent] = useState<{ handle: string; address: string } | null>(
    initialHandle && initialAddress ? { handle: initialHandle, address: initialAddress } : null,
  );
  const [editing, setEditing] = useState(false);
  const [desiredHandle, setDesiredHandle] = useState(initialHandle ?? "");
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const handle = desiredHandle.trim();
    const formatError = captureHandleFormatError(handle);
    if (formatError) {
      setError(formatError);
      setConfirming(false);
      return;
    }
    if (!confirming && current) {
      setConfirming(true);
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/settings/handle", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ handle }),
        });
        const result = (await response.json()) as { handle?: string; address?: string; error?: string };
        if (!response.ok || !result.handle) throw new Error(result.error ?? "Could not change your address.");
        setCurrent({
          handle: result.handle,
          address: result.address ?? formatCaptureAddress(result.handle, captureSuffix, captureDomain),
        });
        setDesiredHandle(result.handle);
        setEditing(false);
        setConfirming(false);
        setCopied(false);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not change your address.");
        setConfirming(false);
      }
    });
  }

  async function copyAddress() {
    if (!current) return;
    await navigator.clipboard.writeText(current.address);
    setCopied(true);
  }

  return (
    <div className="email-setting-state">
      {current ? (
        <div className="email-address-chip">
          <code>{current.address}</code>
          <button type="button" className="button secondary" onClick={copyAddress}>
            {copied ? "Copied" : "Copy address"}
          </button>
        </div>
      ) : (
        <p>Your address still needs to be chosen.</p>
      )}
      <p>
        Forward or CC this address on any email you want preserved. Add a note above the forwarded message and it&apos;s kept separate from the original — so you always know what&apos;s the source and what&apos;s your commentary.
      </p>
      {!editing ? (
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            setEditing(true);
            setError(null);
          }}
        >
          {current ? "Change address" : "Choose address"}
        </button>
      ) : (
        <form className="email-change-address-form" onSubmit={submit}>
          <label>
            <span>Choose a new address</span>
            <div className="email-address-input-row">
              <input
                value={desiredHandle}
                onChange={(event) => {
                  setDesiredHandle(event.target.value);
                  setConfirming(false);
                  setError(null);
                }}
                minLength={3}
                maxLength={32}
                autoComplete="off"
                spellCheck={false}
                aria-describedby={error ? "capture-handle-error" : undefined}
                required
              />
              <span>.{captureSuffix}@{captureDomain}</span>
            </div>
          </label>
          {confirming ? (
            <p className="email-address-warning" role="status">Your old address will stop working immediately.</p>
          ) : null}
          {error ? <p id="capture-handle-error" className="email-form-error" role="alert">{error}</p> : null}
          <div className="email-change-address-actions">
            <button type="submit" className="button primary" disabled={pending}>
              {pending ? "Changing…" : confirming ? "Confirm change" : current ? "Review change" : "Create address"}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setConfirming(false);
                setDesiredHandle(current?.handle ?? "");
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function AddVerifiedAddressForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/settings/addresses", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const result = (await response.json()) as { error?: string; warning?: string; autoVerified?: boolean };
        if (!response.ok) throw new Error(result.error ?? "Could not add this address.");
        setMessage(
          result.autoVerified
            ? "Address verified automatically - it matches your account email."
            : result.warning
              ? `Address added, but ${result.warning}`
              : "Verification email sent - check your inbox.",
        );
        setEmail("");
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not add this address.");
      }
    });
  }

  return (
    <form className="email-capture-form" onSubmit={submit}>
      <label>
        <span>Forwarding address to verify</span>
        <input
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
        />
      </label>
      <button type="submit" className="button primary" disabled={pending}>
        {pending ? "Adding…" : "Add & send verification"}
      </button>
      {message ? <p role="status">{message}</p> : null}
    </form>
  );
}

export function VerifiedAddressRowActions({ addressId, email, isVerified, isDisabled }: { addressId: string; email: string; isVerified: boolean; isDisabled: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function call(action: "resend" | "disable") {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/settings/addresses/${addressId}/${action}`, { method: "POST" });
        const result = (await response.json()) as { error?: string; status?: string };
        if (!response.ok) throw new Error(result.error ?? "Action failed.");
        if (action === "resend") {
          if (result.status !== "sent" && result.status !== "verified") throw new Error("Verification status was not confirmed. Reload before requesting another email.");
          setMessage(result.status === "verified"
            ? `${email} is verified automatically because it matches your account email. No verification email was needed.`
            : `Verification sent to ${email}. Check your inbox and spam folder, then open the link within 24 hours. You can request another link here if needed; no cooldown is currently enforced.`);
        } else {
          setMessage(`${email} is disabled.`);
        }
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Action failed.");
      }
    });
  }

  if (isDisabled) return <span className="muted">Disabled</span>;

  return (
    <div className="email-setting-state">
      {!isVerified ? (
        <button type="button" className="button" onClick={() => call("resend")} disabled={pending}>
          Resend verification
        </button>
      ) : null}
      <button type="button" className="button secondary" onClick={() => call("disable")} disabled={pending}>
        Disable
      </button>
      {message ? <p role="status" className="max-w-sm break-words">{message}</p> : null}
    </div>
  );
}

const deliveryLabels: Record<GuideDelivery["state"], string> = {
  requested: "Not yet submitted",
  sending: "Submission in progress or unresolved. Reload status; do not resend. Ask an administrator to check if this persists.",
  sent: "Accepted by email provider; inbox delivery is not confirmed",
  failed: "Not submitted. The provider rejected this attempt; retry is available.",
  unknown: "Submission outcome unknown. Ask an administrator to check provider logs before any resend.",
};

const guideResponseSchema = z.object({
  sent: z.boolean(),
  complete: z.boolean(),
  recipients: z.array(z.string()),
  deliveries: z.array(z.object({
    recipient: z.string().min(3),
    state: z.enum(["requested", "sending", "sent", "failed", "unknown"]),
    updated_at: z.string(),
  })),
  message: z.string().optional(),
});

export function GuideEmailButton({ initialDeliveries, verifiedEmails }: { initialDeliveries: GuideDelivery[]; verifiedEmails: string[] }) {
  const [pending, startTransition] = useTransition();
  const [deliveries, setDeliveries] = useState(initialDeliveries);
  const [needsReload, setNeedsReload] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const current = [...new Set(verifiedEmails.map(normalizeEmail))].map((recipient) => ({ recipient, delivery: deliveries.find((item) => item.recipient === recipient) }));
  const complete = current.length > 0 && current.every(({ delivery }) => delivery?.state === "sent");
  const retryable = current.some(({ delivery }) => !delivery || delivery.state === "requested" || delivery.state === "failed");
  const unresolved = current.some(({ delivery }) => delivery?.state === "sending" || delivery?.state === "unknown");

  function send() {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/settings/guide-email", { method: "POST" });
        const body: unknown = await response.json();
        if (!response.ok) {
          const failure = z.object({ error: z.string() }).safeParse(body);
          throw new Error(failure.success ? failure.data.error : "Could not send the guide.");
        }
        const parsed = guideResponseSchema.safeParse(body);
        if (!parsed.success) throw new Error("Guide status was not confirmed. Reload delivery status before retrying.");
        const result: GuideDeliveryResult & { message?: string } = parsed.data;
        setDeliveries(result.deliveries);
        setMessage(result.message ?? "Delivery status updated.");
      } catch (error) {
        setNeedsReload(true);
        setMessage(error instanceof Error ? error.message : "Could not send the guide.");
      }
    });
  }

  return (
    <div className="email-setting-state">
      <button type="button" className="button secondary" onClick={send} disabled={pending || !retryable || needsReload}>
        {pending ? "Submitting…" : complete ? "Guide submitted" : current.some(({ delivery }) => delivery?.state === "failed") ? "Retry failed guide recipients" : "Email me a short guide"}
      </button>
      {!current.length ? <p className="muted">Verify an address in step 1 first.</p> : null}
      {current.length ? <ul className="space-y-1 text-sm" aria-label="Guide delivery by recipient">{current.map(({ recipient, delivery }) => <li className="break-words" key={recipient}>{recipient}: {delivery ? deliveryLabels[delivery.state] : "Not yet requested"}</li>)}</ul> : null}
      {needsReload || unresolved ? <SettingsRetry label="Reload delivery status" /> : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
