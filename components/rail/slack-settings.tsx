"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SlackSettingsView } from "../../lib/slack/settings";
import { Button, Card, Pill, buttonClass } from "./primitives";

const FLASH: Record<string, { tone: "success" | "warning"; text: string }> = {
  connected: { tone: "success", text: "Slack is connected and your Slack account is linked. Send the PMM OS bot a file to try it." },
  cancelled: { tone: "warning", text: "Slack was not connected: the request was cancelled in Slack." },
  failed: { tone: "warning", text: "Slack could not be connected. Start again from the button below." },
  signin: { tone: "warning", text: "Sign in to PMM OS before connecting Slack." },
};

async function call(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "That did not work.");
}

// Available to the admin and to members: files sent to the bot land in the workspace of whoever sent them.
export function SlackSettings({ view, flash }: { view: SlackSettingsView; flash?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "warning"; text: string } | null>(flash ? FLASH[flash] ?? null : null);
  const [pending, setPending] = useState(view.pending);

  async function run(action: () => Promise<void>, done: string, after?: () => void) {
    setBusy(true); setMessage(null);
    try {
      await action();
      after?.();
      setMessage({ tone: "success", text: done });
      router.replace("/settings?tab=slack");
      router.refresh();
    } catch (error) {
      setMessage({ tone: "warning", text: error instanceof Error ? error.message : "That did not work." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {message ? <p role="status" className={`rounded-lg px-3 py-2 text-sm ${message.tone === "success" ? "bg-success-tint text-success" : "bg-warning-tint text-warning"}`}>{message.text}</p> : null}

      {pending ? (
        <Card title="Link this Slack account?">
          <p className="text-sm text-ink">
            Slack user <span className="font-mono">{pending.slackUserId}</span> in <strong>{pending.teamName ?? pending.teamId}</strong> asked to add files to your Dataset as <strong>{view.email}</strong>.
          </p>
          <p className="mt-2 text-sm text-ink-muted">Only confirm if you just messaged the PMM OS bot yourself. Whoever uses that Slack account will be able to add files to your Dataset and see your company names.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void run(() => call("/api/v1/settings/slack/link", "POST", { code: pending.code }), "Your Slack account is linked. Send the file to the bot again.", () => setPending(null))}>Link this Slack account</Button>
            <Button variant="outlined" disabled={busy} onClick={() => { setPending(null); router.replace("/settings?tab=slack"); }}>Not me</Button>
          </div>
        </Card>
      ) : view.linkExpired ? (
        <p role="status" className="rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">That link has expired or was already used. Message the bot in Slack to get a new one.</p>
      ) : null}

      <Card title="Slack">
        <p className="text-sm text-ink-muted">Send a file (.eml, .pdf, .pptx or .md, up to 8 MB) to the PMM OS bot in a direct message. It reads the file, shows the company and labels it recognised, and adds it to Dataset Files after you confirm. Nothing is added without your confirmation and no AI is used.</p>

        {view.unavailable ? (
          <p role="status" className="mt-4 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">Slack settings could not be loaded. Reload the page; if this stays, the Slack database update has not been applied yet.</p>
        ) : !view.configured ? (
          <p role="status" className="mt-4 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">Slack is not set up on the server yet.{view.isAdmin ? " Create the Slack app and add its secrets; see docs/slack-connector.md." : " Ask your admin."}</p>
        ) : !view.signedIn ? (
          <p role="status" className="mt-4 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">Sign in to PMM OS to connect Slack.</p>
        ) : (
          <>
            <h3 className="mt-5 text-sm font-medium text-ink">Your linked Slack accounts</h3>
            {view.links.length ? (
              <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
                {view.links.map((link) => {
                  const mayDisconnect = view.isAdmin || link.installedByEmail === view.email;
                  return (
                    <li key={`${link.teamId}:${link.slackUserId}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
                      <div>
                        <div className="font-medium text-ink">{link.teamName ?? link.teamId} <Pill tone="success">Linked</Pill></div>
                        <div className="text-ink-muted">Slack user <span className="font-mono">{link.slackUserId}</span> · since {link.linkedAt.slice(0, 10)}</div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outlined" disabled={busy} onClick={() => void run(() => call(`/api/v1/settings/slack/link?team=${encodeURIComponent(link.teamId)}&user=${encodeURIComponent(link.slackUserId)}`, "DELETE"), "Your Slack account is unlinked.")}>Unlink me</Button>
                        {mayDisconnect ? (
                          <Button variant="text" disabled={busy} onClick={() => {
                            if (window.confirm(`Disconnect ${link.teamName ?? link.teamId}? Everyone linked through this Slack workspace is unlinked. Remove the app in Slack as well to revoke its access.`)) {
                              void run(() => call(`/api/v1/settings/slack/install?team=${encodeURIComponent(link.teamId)}`, "DELETE"), "The Slack workspace is disconnected. Remove the PMM OS app in Slack to revoke its access.");
                            }
                          }}>Disconnect workspace</Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-ink-muted">No Slack account is linked to {view.email} yet.</p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <a href="/api/v1/settings/slack/install" className={buttonClass(view.links.length ? "outlined" : "filled")}>{view.links.length ? "Add another Slack workspace" : "Add to Slack"}</a>
              <span className="text-xs text-ink-muted">Already installed by a teammate? Message the PMM OS bot in Slack and follow its link instead.</span>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
