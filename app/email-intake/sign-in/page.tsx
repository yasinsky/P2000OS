"use client";

import { type FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export default function EmailIntakeSignInPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("sending");
    setError(null);
    const supabase = createSupabaseBrowserClient();
    supabase.auth
      .signInWithOtp({
        email,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=/email-intake/settings` },
      })
      .then(({ error: signInError }) => {
        if (signInError) {
          setStatus("error");
          setError(signInError.message);
          return;
        }
        setStatus("sent");
      });
  }

  return (
    <div className="page-stack email-intake-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Email Intake · Sign in</p>
          <h1>Sign in to manage your inbound address</h1>
          <p>Enter your email address and we&apos;ll send you a one-time sign-in link.</p>
        </div>
      </div>
      <section className="panel">
        {status === "sent" ? (
          <p>Check <strong>{email}</strong> for a sign-in link.</p>
        ) : (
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
            <button type="submit" className="button primary" disabled={status === "sending"}>
              {status === "sending" ? "Sending…" : "Send sign-in link"}
            </button>
            {error ? <p role="alert">{error}</p> : null}
          </form>
        )}
      </section>
    </div>
  );
}
