"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState, useTransition } from "react";
import { formatEmailTimestamp } from "../lib/email-intake/date-format";
import { extractCampaignSignals } from "../lib/email-intake/link-signals";
import type { LinkEvidenceWithRule, LinkRuleSuggestion } from "../lib/email-intake/sender-profile";
import type { EmailIntakeLinkEvidence, EmailIntakeSenderLinkRule } from "../lib/email-intake/types";
import { isTrackingRedirectUrl } from "../supabase/functions/_shared/link-evidence";
import { Badge, Section } from "./ui";

type ApiResult = { emailId?: string; error?: string };

export function ManualEmailCaptureForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch("/api/v1/email-intake/captures", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(data),
        });
        const result = await response.json() as ApiResult;
        if (!response.ok || !result.emailId) throw new Error(result.error ?? "The source could not be captured.");
        router.push(`/email-intake/emails/${result.emailId}`);
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "The source could not be captured.");
      }
    });
  }

  return (
    <form className="email-capture-form" onSubmit={submit}>
      <div className="email-capture-grid">
        <label><span>Forwarded by</span><input name="forwardingSender" type="email" required placeholder="you@company.com" /></label>
        <label><span>Capture address</span><input name="inboundRecipient" type="email" required defaultValue="capture+manual@inbound.example.com" /></label>
      </div>
      <label>
        <span>Complete forwarded source</span>
        <textarea name="rawSource" rows={13} required placeholder={`Why this matters to our positioning…\n\n---------- Forwarded message ---------\nFrom: Jane Smith <jane@customer.com>\nDate: 3 August 2026 at 14:32\nSubject: Re: Enterprise proposal\nTo: you@company.com\n\nOriginal message body…`} />
      </label>
      <div className="email-form-footer">
        <button className="button primary" type="submit" disabled={pending}>{pending ? "Preserving source…" : "Preserve & parse"}</button>
        <p>Manual capture is a secure first-release path. Postmark automation is listed in the enablement plan.</p>
      </div>
      {message ? <p className="email-form-error" role="alert">{message}</p> : null}
    </form>
  );
}

export function EmailCorrectionForm({ emailId, defaults }: { emailId: string; defaults: { subject: string; sender: string; sentAt: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fieldName = String(form.get("fieldName") ?? "");
    const value = String(form.get(fieldName) ?? "");
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/corrections`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fieldName, value, reason: form.get("reason") }),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Correction could not be saved.");
        setMessage("Correction saved with an immutable audit record.");
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Correction could not be saved.");
      }
    });
  }

  return (
    <form className="email-correction-form" onSubmit={submit}>
      <label><span>Field to correct</span><select name="fieldName" defaultValue="subject"><option value="subject">Subject</option><option value="original_sender_email">Original sender</option><option value="sent_at">Sent date</option></select></label>
      <div className="email-correction-values">
        <label><span>Subject value</span><input name="subject" defaultValue={defaults.subject} /></label>
        <label><span>Original sender value</span><input name="original_sender_email" type="email" defaultValue={defaults.sender} /></label>
        <label><span>Sent date value</span><input name="sent_at" defaultValue={defaults.sentAt} placeholder="2026-08-03T14:32:00Z" /></label>
      </div>
      <label><span>Reason (optional)</span><input name="reason" maxLength={1000} placeholder="Why the parser result needs correction" /></label>
      <div className="email-form-footer"><button className="button primary" type="submit" disabled={pending}>{pending ? "Saving…" : "Save correction"}</button>{message ? <p role="status">{message}</p> : null}</div>
    </form>
  );
}

export function EmailLifecycleActions({ emailId, archived }: { emailId: string; archived: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function act(action: "archive" | "unarchive" | "delete") {
    if (action === "delete" && !window.confirm(
      "Delete this evidence? It leaves the app immediately; the source is purged for good after 30 days.",
    )) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/lifecycle`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "The action could not be completed.");
        if (action === "delete") {
          router.push("/email-intake");
          return;
        }
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "The action could not be completed.");
      }
    });
  }

  return (
    <div className="email-lifecycle-actions">
      <button className="button secondary" type="button" disabled={pending} onClick={() => act(archived ? "unarchive" : "archive")}>
        {pending ? "Working…" : archived ? "Restore from archive" : "Archive"}
      </button>
      <button className="button ghost" type="button" disabled={pending} onClick={() => act("delete")}>Delete</button>
      {message ? <p className="email-form-error" role="alert">{message}</p> : null}
    </div>
  );
}

export function CompanyMatchBanner({
  emailId,
  initialMatch,
}: {
  emailId: string;
  initialMatch: { companyId: string; companyName: string; confidence: number; status: "suggested" | "confirmed" | "dismissed"; evidenceId: string | null } | null;
}) {
  const router = useRouter();
  const [match, setMatch] = useState(initialMatch);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialMatch) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/match-company`, { method: "POST" });
        const result = await response.json() as { matchedCompany?: typeof initialMatch };
        if (!cancelled) setMatch(result.matchedCompany ?? null);
      } catch {
        // Leave unmatched; the user can still recognize the sender manually.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailId]);

  if (!match || match.status === "dismissed") return null;

  function decide(decision: "confirm" | "dismiss") {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/match-company/decision`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decision }),
        });
        const responseText = await response.text();
        let result: { error?: string; status?: string; evidenceId?: string } = {};
        if (responseText) {
          try {
            result = JSON.parse(responseText) as typeof result;
          } catch {
            // A framework or proxy may return a non-JSON error body. Keep the
            // user-facing failure stable instead of surfacing JSON.parse.
          }
        }
        if (!response.ok) throw new Error(result.error ?? "The decision could not be saved.");
        setMatch((current) => current
          ? { ...current, status: decision === "confirm" ? "confirmed" : "dismissed", evidenceId: result.evidenceId ?? current.evidenceId }
          : current);
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "The decision could not be saved.");
      }
    });
  }

  return (
    <div className="email-company-match-banner">
      <p>
        {match.status === "confirmed"
          ? <>Added as evidence for <strong>{match.companyName}</strong> in Market Signals.</>
          : <>This looks like it&apos;s from <strong>{match.companyName}</strong> ({Math.round(match.confidence * 100)}% confidence). Add it as Market Signals evidence?</>}
      </p>
      {match.status === "suggested" ? (
        <div className="email-company-match-actions">
          <button className="button primary" type="button" disabled={pending} onClick={() => decide("confirm")}>Add as evidence</button>
          <button className="button ghost" type="button" disabled={pending} onClick={() => decide("dismiss")}>Not this company</button>
        </div>
      ) : match.evidenceId ? (
        <a className="text-link" href={`/competitive-intelligence/evidence/${match.evidenceId}`}>View evidence →</a>
      ) : null}
      {message ? <p className="email-form-error" role="alert">{message}</p> : null}
    </div>
  );
}

function linkCategoryTone(category: EmailIntakeLinkEvidence["category"]) {
  if (category === "tracking") return "warning" as const;
  if (category === "unsubscribe") return "info" as const;
  if (category === "content") return "positive" as const;
  if (category === "social") return "purple" as const;
  return "neutral" as const;
}

function CaptureLinkContent({ emailId, link, onCaptured }: {
  emailId: string;
  link: EmailIntakeLinkEvidence;
  onCaptured: (update: { contentType: string; storedContentPath: string; normalizedText: string; fetchedAt: string }) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);

  function capture() {
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/links/${link.id}/capture`, { method: "POST" });
        const result = await response.json() as {
          contentType?: string;
          storedContentPath?: string;
          normalizedText?: string;
          fetchedAt?: string;
          error?: string;
        };
        if (!response.ok || !result.storedContentPath || !result.normalizedText || !result.contentType || !result.fetchedAt) {
          throw new Error(result.error ?? "This link's content could not be captured.");
        }
        onCaptured({
          contentType: result.contentType,
          storedContentPath: result.storedContentPath,
          normalizedText: result.normalizedText,
          fetchedAt: result.fetchedAt,
        });
      } catch (captureError) {
        setError(captureError instanceof Error ? captureError.message : "This link's content could not be captured.");
      }
    });
  }

  function openStoredDocument() {
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/links/${link.id}/capture/signed-link`, { method: "POST" });
        const result = await response.json() as { url?: string; error?: string };
        if (!response.ok || !result.url) throw new Error(result.error ?? "The stored document link could not be created.");
        setSignedUrl(result.url);
        window.open(result.url, "_blank", "noopener,noreferrer");
      } catch (linkError) {
        setError(linkError instanceof Error ? linkError.message : "The stored document link could not be created.");
      }
    });
  }

  if (!link.normalizedText) {
    return (
      <p className="email-link-capture">
        <button className="button secondary" type="button" disabled={pending} onClick={capture}>
          {pending ? "Capturing…" : "Capture page as evidence"}
        </button>
        {error ? <span className="email-form-error" role="alert">{error}</span> : null}
      </p>
    );
  }

  const preview = link.normalizedText.length > 400 ? `${link.normalizedText.slice(0, 400)}…` : link.normalizedText;
  return (
    <div className="email-link-capture email-link-captured">
      <p className="email-link-capture-preview">{preview}</p>
      <p className="email-link-capture-meta">
        <button className="button ghost" type="button" disabled={pending} onClick={openStoredDocument}>
          {signedUrl ? "Open captured page again →" : "Open captured page →"}
        </button>
        {link.fetchedAt ? <small>Captured {formatEmailTimestamp(link.fetchedAt)}</small> : null}
      </p>
      {error ? <p className="email-form-error" role="alert">{error}</p> : null}
    </div>
  );
}

function DismissLinkButton({ emailId, link, onChange }: {
  emailId: string;
  link: EmailIntakeLinkEvidence;
  onChange: (dismissedAt: string | null, suggestion: LinkRuleSuggestion | null) => void;
}) {
  const [pending, startTransition] = useTransition();
  const dismissed = Boolean(link.dismissedAt);

  function toggle() {
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/links/${link.id}/dismiss`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dismissed: !dismissed }),
        });
        const result = await response.json() as { dismissed?: boolean; suggestion?: LinkRuleSuggestion | null; error?: string };
        if (!response.ok) throw new Error(result.error ?? "This link's review state could not be saved.");
        onChange(result.dismissed ? new Date().toISOString() : null, result.suggestion ?? null);
      } catch {
        // Best-effort affordance -- a failed toggle just leaves the link's
        // current state unchanged, which is safe either way.
      }
    });
  }

  return (
    <button className="button ghost" type="button" disabled={pending} onClick={toggle}>
      {pending ? "Saving…" : dismissed ? "Restore" : "Dismiss"}
    </button>
  );
}

function LinkRuleSuggestionPrompt({ emailId, suggestion, onDismissSuggestion }: {
  emailId: string;
  suggestion: LinkRuleSuggestion;
  onDismissSuggestion: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function accept() {
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/link-rules`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ linkSignature: suggestion.linkSignature }),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "The rule could not be saved.");
        onDismissSuggestion();
        router.refresh();
      } catch (saveError) {
        setError(saveError instanceof Error ? saveError.message : "The rule could not be saved.");
      }
    });
  }

  return (
    <div className="email-link-rule-suggestion" role="status">
      <p>
        You’ve dismissed {suggestion.description} in {suggestion.observationCount} emails from this sender.
        Always dismiss them, and skip checking where they lead?
      </p>
      <div className="email-link-rule-actions">
        <button className="button primary" type="button" disabled={pending} onClick={accept}>
          {pending ? "Saving…" : "Always dismiss these"}
        </button>
        <button className="button ghost" type="button" disabled={pending} onClick={onDismissSuggestion}>Not now</button>
      </div>
      {error ? <p className="email-form-error" role="alert">{error}</p> : null}
    </div>
  );
}

function LinkRuleList({ emailId, rules }: { emailId: string; rules: EmailIntakeSenderLinkRule[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function remove(ruleId: string) {
    startTransition(async () => {
      await fetch(`/api/v1/email-intake/emails/${emailId}/link-rules/${ruleId}`, { method: "DELETE" });
      router.refresh();
    });
  }

  if (!rules.length) return null;
  return (
    <details className="email-link-rules">
      <summary>{rules.length} remembered link rule{rules.length === 1 ? "" : "s"} for this sender</summary>
      <ul>
        {rules.map((rule) => (
          <li key={rule.id}>
            <span>
              <strong>Always dismiss {rule.description}</strong>
              <small>
                Learned from {rule.observationCount} dismissals · applied {rule.appliedCount} time{rule.appliedCount === 1 ? "" : "s"}
              </small>
            </span>
            <button className="button ghost" type="button" disabled={pending} onClick={() => remove(rule.id)}>Remove rule</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function EmailLinkSection({
  emailId,
  initialLinks,
  linksUnavailable = false,
  senderLinkRules = [],
  initialSuggestions = [],
}: {
  emailId: string;
  initialLinks: LinkEvidenceWithRule[];
  linksUnavailable?: boolean;
  senderLinkRules?: EmailIntakeSenderLinkRule[];
  initialSuggestions?: LinkRuleSuggestion[];
}) {
  const router = useRouter();
  const [links, setLinks] = useState(initialLinks);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [suggestion, setSuggestion] = useState<LinkRuleSuggestion | null>(initialSuggestions[0] ?? null);
  const dismissedCount = links.filter((link) => link.dismissedAt).length;
  const visibleLinks = links.filter((link) => showDismissed || !link.dismissedAt);
  // Rule-covered links are excluded: the button should not offer to check
  // destinations the user has already told us to stop checking.
  const resolvableCount = links.filter((link) =>
    !link.learnedRule
    && ((link.category === "unclassified" && !link.resolvedUrl)
      || (link.category === "tracking" && (!link.resolvedUrl || isTrackingRedirectUrl(link.resolvedUrl))))).length;

  function resolve() {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/email-intake/emails/${emailId}/links/resolve`, { method: "POST" });
        const result = await response.json() as {
          resolved?: Array<{ id: string; resolvedUrl: string; category: EmailIntakeLinkEvidence["category"] }>;
          skipped?: Array<{ id: string; reason: string }>;
          failedCount?: number;
          error?: string;
        };
        if (!response.ok) throw new Error(result.error ?? "Links could not be resolved.");
        setLinks((current) => current.map((link) => {
          const match = result.resolved?.find((row) => row.id === link.id);
          return match ? { ...link, resolvedUrl: match.resolvedUrl, category: match.category } : link;
        }));
        const skippedCount = result.skipped?.length ?? 0;
        const notes = [
          skippedCount ? `${skippedCount} link${skippedCount === 1 ? "" : "s"} skipped by your remembered rules — no lookup needed.` : null,
          result.failedCount ? `${result.failedCount} link${result.failedCount === 1 ? "" : "s"} could not be resolved and were left unchanged.` : null,
        ].filter(Boolean);
        if (notes.length) setMessage(notes.join(" "));
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Links could not be resolved.");
      }
    });
  }

  return (
    <Section
      title="Links"
      description="Check where wrapped links lead, then capture useful pages as evidence"
      action={!linksUnavailable && resolvableCount
        ? <button className="button secondary" type="button" disabled={pending} onClick={resolve}>
            {pending ? "Checking…" : `Check ${resolvableCount} link destination${resolvableCount === 1 ? "" : "s"}`}
          </button>
        : !linksUnavailable && links.some((link) => link.resolvedUrl)
          ? <Badge tone="positive">Destinations checked</Badge>
          : undefined}
    >
      {linksUnavailable ? (
        <div className="empty-state email-links-unavailable" role="status">
          <strong>Links unavailable</strong>
          <p>We couldn’t load links from this email. The email and other evidence are still available. Refresh to try again.</p>
        </div>
      ) : links.length ? (
        <div className="email-link-list">
          {suggestion ? (
            <LinkRuleSuggestionPrompt
              emailId={emailId}
              suggestion={suggestion}
              onDismissSuggestion={() => setSuggestion(null)}
            />
          ) : null}
          <LinkRuleList emailId={emailId} rules={senderLinkRules} />
          {visibleLinks.map((link) => {
            const campaignSignals = extractCampaignSignals(link.resolvedUrl, link.rawUrl);
            return <details key={link.id} className={link.dismissedAt ? "email-link-dismissed" : undefined}>
              <summary>
                <span><strong>{link.label || link.rawUrl}</strong>{link.label ? <small>{link.rawUrl}</small> : null}</span>
                <span className="email-link-badges">
                  {link.learnedRule ? <Badge tone="info">Your rule</Badge> : null}
                  {link.isBrowserPreview ? <Badge tone="info">Browser preview</Badge> : null}
                  <Badge tone={linkCategoryTone(link.category)}>{link.category}</Badge>
                </span>
              </summary>
              {link.learnedRule
                ? <p className="email-link-learned-rule"><small>Dismissed automatically by your rule: always dismiss {link.learnedRule.description}.</small></p>
                : null}
              {link.resolvedUrl ? <p className="email-link-resolved"><small>Resolved to {new URL(link.resolvedUrl).hostname}</small></p> : null}
              {campaignSignals.length ? (
                <dl className="email-link-campaign" aria-label="Campaign context">
                  {campaignSignals.map((signal) => (
                    <div key={signal.key}><dt>{signal.label}</dt><dd>{signal.value}</dd></div>
                  ))}
                </dl>
              ) : null}
              <p className="email-link-destination"><a href={link.resolvedUrl || link.rawUrl} target="_blank" rel="noreferrer">Open destination →</a></p>
              {link.category === "content"
                ? <CaptureLinkContent
                    emailId={emailId}
                    link={link}
                    onCaptured={(update) => setLinks((current) => current.map((row) => (row.id === link.id ? { ...row, ...update } : row)))}
                  />
                : null}
              <p className="email-link-review">
                <DismissLinkButton
                  emailId={emailId}
                  link={link}
                  onChange={(dismissedAt, nextSuggestion) => {
                    setLinks((current) => current.map((row) => (row.id === link.id ? { ...row, dismissedAt, learnedRule: null } : row)));
                    if (nextSuggestion) setSuggestion(nextSuggestion);
                  }}
                />
              </p>
            </details>;
          })}
        </div>
      ) : <div className="empty-state"><strong>No links found</strong><p>This email had no links to extract, or link extraction has not run for it yet.</p></div>}
      {dismissedCount
        ? <button className="button ghost" type="button" onClick={() => setShowDismissed((current) => !current)}>
            {showDismissed ? "Hide dismissed links" : `Show ${dismissedCount} dismissed link${dismissedCount === 1 ? "" : "s"}`}
          </button>
        : null}
      {message ? <p className="email-form-error" role="alert">{message}</p> : null}
    </Section>
  );
}
