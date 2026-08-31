"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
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

export function VerifiedAddressRowActions({ addressId, isVerified, isDisabled }: { addressId: string; isVerified: boolean; isDisabled: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function call(action: "resend" | "disable") {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/settings/addresses/${addressId}/${action}`, { method: "POST" });
        const result = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Action failed.");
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
      {message ? <p role="alert">{message}</p> : null}
    </div>
  );
}

export function GuideEmailButton({ alreadySent, verifiedEmails }: { alreadySent: boolean; verifiedEmails: string[] }) {
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState(alreadySent);
  const [message, setMessage] = useState<string | null>(null);
  const hasVerifiedAddress = verifiedEmails.length > 0;

  function send() {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/settings/guide-email", { method: "POST" });
        const result = (await response.json()) as { sent?: boolean; message?: string; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Could not send the guide.");
        setSent(true);
        setMessage(result.message ?? "Sent.");
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not send the guide.");
      }
    });
  }

  return (
    <div className="email-setting-state">
      <button type="button" className="button secondary" onClick={send} disabled={pending || sent || !hasVerifiedAddress}>
        {sent ? "Guide sent" : pending ? "Sending…" : "Email me a short guide"}
      </button>
      {!hasVerifiedAddress && !sent ? <p className="muted">Verify an address in step 1 first.</p> : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
