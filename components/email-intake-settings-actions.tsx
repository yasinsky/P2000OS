"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";

export function GenerateInboundTokenButton({ hasToken, inboundDomain }: { hasToken: boolean; inboundDomain: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [issued, setIssued] = useState<{ token: string; tokenHint: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function generate() {
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/settings/token", { method: "POST" });
        const result = (await response.json()) as { token?: string; tokenHint?: string; error?: string };
        if (!response.ok || !result.token) throw new Error(result.error ?? "Could not generate a token.");
        setIssued({ token: result.token, tokenHint: result.tokenHint! });
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not generate a token.");
      }
    });
  }

  if (issued) {
    return (
      <div className="email-setting-state">
        <p>
          Your inbound address token (shown once): <code>{issued.token}</code>
        </p>
        <p>Use it as: <code>{`capture+${issued.token}@${inboundDomain}`}</code></p>
      </div>
    );
  }

  return (
    <div className="email-setting-state">
      <button type="button" className="button primary" onClick={generate} disabled={pending}>
        {pending ? "Generating…" : hasToken ? "Rotate token" : "Generate inbound token"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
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
        const result = (await response.json()) as { error?: string; warning?: string };
        if (!response.ok) throw new Error(result.error ?? "Could not add this address.");
        setMessage(result.warning ? `Address added, but ${result.warning}` : "Verification email sent - check your inbox.");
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
