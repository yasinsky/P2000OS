"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";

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
