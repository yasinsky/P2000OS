"use client";

import { type FormEvent, useState } from "react";
import {
  createSupabaseBrowserClient,
  type SupabaseBrowserConfig,
} from "@/lib/supabase/client";

const CONFIGURATION_ERROR =
  "Sign-in is temporarily unavailable because the Supabase connection is not configured.";
const REQUEST_ERROR = "We could not send the sign-in link. Please try again.";

export function EmailIntakeSignInForm({
  supabaseConfig,
}: {
  supabaseConfig: SupabaseBrowserConfig | null;
}) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!supabaseConfig) {
      setStatus("error");
      setError(CONFIGURATION_ERROR);
      return;
    }

    setStatus("sending");
    setError(null);

    try {
      const supabase = createSupabaseBrowserClient(supabaseConfig);
      const { error: signInError } = await supabase.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/email-intake/settings`,
        },
      });

      if (signInError) {
        setStatus("error");
        setError(signInError.message);
        return;
      }

      setStatus("sent");
    } catch (signInError) {
      setStatus("error");
      setError(signInError instanceof Error ? signInError.message : REQUEST_ERROR);
    }
  }

  if (status === "sent") {
    return <p>Check <strong>{email}</strong> for a sign-in link.</p>;
  }

  const visibleError = error ?? (supabaseConfig ? null : CONFIGURATION_ERROR);

  return (
    <form className="email-capture-form" onSubmit={handleSubmit}>
      <label>
        <span>Email address</span>
        <input
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
        />
      </label>
      <button
        type="submit"
        className="button primary"
        disabled={status === "sending" || !supabaseConfig}
      >
        {status === "sending" ? "Sending…" : "Send sign-in link"}
      </button>
      {visibleError ? <p role="alert">{visibleError}</p> : null}
    </form>
  );
}
