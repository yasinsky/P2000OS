"use client";

import { useState } from "react";
import type { CredentialCategory, CredentialGuide } from "../../lib/credentials/catalog";

// The key-shape RegExp stays on the server: a RegExp cannot be passed to a client component.
export type ClientCategory = Omit<CredentialCategory, "providers"> & { providers: Omit<CredentialGuide, "pattern">[] };

interface Connected { provider: string; last4: string; status: string }

const STATUS_TEXT: Record<string, string> = { valid: "connected and accepted", invalid: "rejected by the provider", unchecked: "saved, not yet checked" };

// Per-category setup guidance and key entry. Keys are write-only: the page only ever sees the last four characters.
export function ProviderKeysPanel({ categories, initial, shared = [], storageReady }: { categories: ClientCategory[]; initial: Connected[]; shared?: string[]; storageReady: boolean }) {
  const [connected, setConnected] = useState(() => new Map(initial.map((item) => [item.provider, item])));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string>>({});

  async function save(provider: string) {
    setBusy(provider); setMessages((m) => ({ ...m, [provider]: "" }));
    try {
      const response = await fetch("/api/v1/settings/credentials", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider, key: drafts[provider] ?? "" }) });
      const payload = await response.json().catch(() => ({})) as { error?: string; status?: string; last4?: string };
      if (!response.ok) throw new Error(payload.error ?? "The key could not be saved.");
      setConnected((current) => new Map(current).set(provider, { provider, last4: payload.last4 ?? "", status: payload.status ?? "unchecked" }));
      setDrafts((d) => ({ ...d, [provider]: "" }));
    } catch (error) {
      setMessages((m) => ({ ...m, [provider]: error instanceof Error ? error.message : "The key could not be saved." }));
    } finally { setBusy(null); }
  }

  async function remove(provider: string) {
    setBusy(provider);
    try {
      const response = await fetch(`/api/v1/settings/credentials?provider=${encodeURIComponent(provider)}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      setConnected((current) => { const next = new Map(current); next.delete(provider); return next; });
    } catch { setMessages((m) => ({ ...m, [provider]: "The key could not be removed." })); } finally { setBusy(null); }
  }

  return (
    <div className="space-y-6 text-sm">
      {!storageReady ? <p role="status" className="rounded-lg bg-warning-tint px-3 py-2 text-warning">Key storage is not set up on the server (CREDENTIALS_MASTER_KEY is missing), so keys cannot be saved yet.</p> : null}
      {categories.map((category) => (
        <section key={category.id} aria-labelledby={`keys-${category.id}`} className="space-y-3">
          <div>
            <h3 id={`keys-${category.id}`} className="font-medium text-ink">{category.label}</h3>
            <p className="text-ink-muted">{category.purpose}</p>
          </div>
          {category.providers.map((guide) => {
            const current = connected.get(guide.provider);
            return (
              <div key={guide.provider} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink">{guide.label}</span>
                  <span className="text-ink-muted">{current ? `Key ending ${current.last4} · ${STATUS_TEXT[current.status] ?? current.status}` : shared.includes(guide.provider) ? "Using the shared key set on the server" : "Not connected"}</span>
                </div>
                <p className="mt-1 text-ink-muted">{guide.freeTier}</p>
                <details className="mt-2">
                  <summary className="cursor-pointer text-ink">How to get a key</summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-muted">
                    {guide.steps.map((step) => <li key={step}>{step}</li>)}
                  </ol>
                  <p className="mt-2"><a className="underline" href={guide.signupUrl} target="_blank" rel="noreferrer">Create an account</a> · <a className="underline" href={guide.keysUrl} target="_blank" rel="noreferrer">Open the keys page</a></p>
                </details>
                <form className="mt-3 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void save(guide.provider); }}>
                  <label className="sr-only" htmlFor={`key-${guide.provider}`}>{guide.label} API key</label>
                  <input
                    id={`key-${guide.provider}`} type="password" autoComplete="off" spellCheck={false}
                    value={drafts[guide.provider] ?? ""} onChange={(event) => setDrafts((d) => ({ ...d, [guide.provider]: event.target.value }))}
                    placeholder={current ? "Paste a new key to replace it" : shared.includes(guide.provider) ? "Optional: paste your own key to override the shared one" : guide.example}
                    className="min-w-0 flex-1 rounded border border-line px-2 py-1"
                  />
                  <button type="submit" disabled={!storageReady || busy === guide.provider || !(drafts[guide.provider] ?? "").trim()} className="rounded border border-line px-3 py-1 disabled:opacity-40">{current ? "Replace" : "Connect"}</button>
                  {current ? <button type="button" disabled={busy === guide.provider} onClick={() => void remove(guide.provider)} className="rounded border border-line px-3 py-1 disabled:opacity-40">Remove</button> : null}
                </form>
                {messages[guide.provider] ? <p role="alert" className="mt-2 text-danger">{messages[guide.provider]}</p> : null}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
