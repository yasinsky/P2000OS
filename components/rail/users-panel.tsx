"use client";

import { useState } from "react";

export interface UserRowView {
  email: string; role: "admin" | "member"; workspaceId: string; displayName: string | null;
  disabledAt: string | null; pooledCapUsd: number; databaseBound: boolean;
}

async function call(method: string, body: unknown) {
  const response = await fetch("/api/v1/settings/users", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "That did not work.");
}

// Admin-only. Adding someone here is the second half: the first is the Cloudflare Access policy that lets them log in.
export function UsersPanel({ initial }: { initial: UserRowView[] }) {
  const [users, setUsers] = useState(initial);
  const [form, setForm] = useState({ email: "", workspaceId: "", displayName: "", cap: "5" });
  const [caps, setCaps] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function reload() {
    const response = await fetch("/api/v1/settings/users");
    if (response.ok) setUsers(((await response.json()) as { users: UserRowView[] }).users);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await action(); await reload(); } catch (error) { setMessage(error instanceof Error ? error.message : "That did not work."); } finally { setBusy(false); }
  }

  const binding = form.workspaceId.trim() ? `DB_${form.workspaceId.trim().toUpperCase()}` : "DB_<NAME>";

  return (
    <div className="space-y-6 text-sm">
      <ul className="divide-y divide-line rounded-lg border border-line">
        {users.map((user) => (
          <li key={user.email} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div>
              <div className="font-medium text-ink">{user.displayName ? `${user.displayName} · ` : ""}{user.email}</div>
              <div className="text-ink-muted">
                {user.role === "admin" ? "Admin" : `Member · workspace ${user.workspaceId}`}
                {user.disabledAt ? " · access paused" : ""}
                {!user.databaseBound ? " · database not bound" : ""}
              </div>
            </div>
            {user.role === "member" ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-ink-muted" htmlFor={`cap-${user.email}`}>Shared-key allowance (USD/month)</label>
                <input
                  id={`cap-${user.email}`} inputMode="decimal" className="w-20 rounded border border-line px-2 py-1"
                  value={caps[user.email] ?? String(user.pooledCapUsd)} onChange={(event) => setCaps((c) => ({ ...c, [user.email]: event.target.value }))}
                />
                <button type="button" disabled={busy} className="rounded border border-line px-3 py-1 disabled:opacity-40"
                  onClick={() => void run(() => call("PATCH", { email: user.email, pooledCapUsd: Number(caps[user.email] ?? user.pooledCapUsd) }))}>Save</button>
                <button type="button" disabled={busy} className="rounded border border-line px-3 py-1 disabled:opacity-40"
                  onClick={() => void run(() => call("PATCH", { email: user.email, disabled: !user.disabledAt }))}>{user.disabledAt ? "Restore access" : "Pause access"}</button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      <form className="space-y-3 rounded-lg border border-line p-3" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await call("POST", { email: form.email, workspaceId: form.workspaceId, displayName: form.displayName, pooledCapUsd: Number(form.cap) });
          setForm({ email: "", workspaceId: "", displayName: "", cap: "5" });
        });
      }}>
        <h3 className="font-medium text-ink">Add a member</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1"><span className="text-ink-muted">Email (the one they log in with)</span>
            <input type="email" required className="w-full rounded border border-line px-2 py-1" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
          <label className="space-y-1"><span className="text-ink-muted">Name (optional)</span>
            <input className="w-full rounded border border-line px-2 py-1" value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} /></label>
          <label className="space-y-1"><span className="text-ink-muted">Workspace name</span>
            <input required placeholder="friend" className="w-full rounded border border-line px-2 py-1" value={form.workspaceId} onChange={(event) => setForm({ ...form, workspaceId: event.target.value })} /></label>
          <label className="space-y-1"><span className="text-ink-muted">Shared-key allowance (USD/month)</span>
            <input inputMode="decimal" className="w-full rounded border border-line px-2 py-1" value={form.cap} onChange={(event) => setForm({ ...form, cap: event.target.value })} /></label>
        </div>
        <details className="text-ink-muted">
          <summary className="cursor-pointer text-ink">Before you add them</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Create a D1 database for them and bind it in <code>wrangler.jsonc</code> as <code>{binding}</code>.</li>
            <li>Apply the migrations to that database.</li>
            <li>Deploy, then add them here.</li>
            <li>Add their email to the Cloudflare Access policy so they can receive the login link.</li>
          </ol>
        </details>
        <button type="submit" disabled={busy} className="rounded border border-line px-3 py-1 disabled:opacity-40">Add member</button>
      </form>
      {message ? <p role="alert" className="text-danger">{message}</p> : null}
    </div>
  );
}
