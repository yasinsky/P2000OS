"use client";

import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type ReactNode,
  useState,
  useTransition,
} from "react";
import type { CiCompany } from "../lib/competitive-intelligence/types";
import { CI_TAXONOMY } from "../lib/competitive-intelligence/types";

type ActionResult = {
  error?: string;
  code?: string;
  [key: string]: unknown;
};

function useApiAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "error">("success");

  async function act(
    endpoint: string,
    body: Record<string, unknown> = {},
    options: { method?: string; success?: string; redirect?: (result: ActionResult) => string | null } = {},
  ) {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(endpoint, {
          method: options.method ?? "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = await response.json() as ActionResult;
        if (!response.ok) throw new Error(result.error ?? "The action could not be completed.");
        setTone("success");
        setMessage(options.success ?? "Saved.");
        const redirect = options.redirect?.(result);
        if (redirect) router.push(redirect);
        router.refresh();
      } catch (error) {
        setTone("error");
        setMessage(error instanceof Error ? error.message : "The action could not be completed.");
      }
    });
  }

  return { act, pending, message, tone, setMessage };
}

function StatusMessage({ message, tone }: { message: string | null; tone: "success" | "error" }) {
  return message ? (
    <p className={`ci-form-message ci-form-message--${tone}`} role="status">
      {message}
    </p>
  ) : null;
}

export function CreateCompanyForm() {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/companies",
      Object.fromEntries(form.entries()),
      {
        success: "Company added.",
        redirect: (result) => {
          const company = result.company as { id?: string } | undefined;
          return company?.id
            ? `/competitive-intelligence/companies/${company.id}`
            : null;
        },
      },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Official company name</span>
          <input name="name" required maxLength={160} placeholder="Acme, Inc." />
        </label>
        <label>
          <span>Website</span>
          <input name="websiteUrl" type="url" placeholder="https://example.com" />
        </label>
      </div>
      <label>
        <span>Known legal entities</span>
        <input name="legalEntities" placeholder="One per line or comma-separated" />
      </label>
      <label>
        <span>Product URLs</span>
        <textarea name="productUrls" rows={2} placeholder="One public URL per line" />
      </label>
      <label>
        <span>Social account URLs</span>
        <textarea name="socialUrls" rows={2} placeholder="One public URL per line" />
      </label>
      <label>
        <span>Context notes</span>
        <textarea name="notes" rows={3} maxLength={4000} placeholder="What matters about this competitor?" />
      </label>
      <div className="ci-form-footer">
        <button className="button primary" disabled={pending}>
          {pending ? "Adding…" : "Add company"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function AddSourceForm({ companyId }: { companyId: string }) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/sources",
      { companyId, ...Object.fromEntries(form.entries()) },
      { success: "Source added and queued for capture." },
    );
  }
  return (
    <form className="ci-form ci-form--compact" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Source label</span>
          <input name="label" maxLength={160} placeholder="Product newsroom" />
        </label>
        <label>
          <span>Source type</span>
          <select name="sourceType" defaultValue="website">
            <option value="website">Website</option>
            <option value="blog">Blog</option>
            <option value="newsroom">Newsroom</option>
            <option value="release-notes">Release notes</option>
            <option value="documentation">Documentation</option>
          </select>
        </label>
      </div>
      <label>
        <span>Public HTTP(S) URL</span>
        <input name="url" type="url" required placeholder="https://example.com/news" />
      </label>
      <label>
        <span>Check cadence</span>
        <select name="cadenceHours" defaultValue="168">
          <option value="24">Daily</option>
          <option value="72">Every 3 days</option>
          <option value="168">Weekly</option>
          <option value="720">Monthly</option>
        </select>
      </label>
      <div className="ci-form-footer">
        <button className="button primary" disabled={pending}>
          {pending ? "Adding…" : "Add source"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function AddEvidenceForm({ companies }: { companies: CiCompany[] }) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/evidence",
      Object.fromEntries(form.entries()),
      {
        success: "Immutable evidence captured.",
        redirect: (result) =>
          typeof result.evidenceId === "string"
            ? `/competitive-intelligence/evidence/${result.evidenceId}`
            : null,
      },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Company</span>
          <select name="companyId" required defaultValue="">
            <option value="" disabled>Select company</option>
            {companies.map((company) => (
              <option key={company.id} value={company.id}>{company.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Publication date</span>
          <input name="publishedAt" type="date" />
        </label>
      </div>
      <label>
        <span>Evidence title</span>
        <input name="title" required maxLength={300} placeholder="Announcement or document title" />
      </label>
      <div className="ci-field-grid">
        <label>
          <span>Original public URL</span>
          <input name="originalUrl" type="url" placeholder="https://example.com/source" />
        </label>
        <label>
          <span>Author</span>
          <input name="author" maxLength={200} />
        </label>
      </div>
      <label>
        <span>Original text</span>
        <textarea name="content" required rows={10} placeholder="Paste the unmodified public text here." />
      </label>
      <p className="ci-form-help">
        The original is stored append-only. Cleaning and classification create derived records without changing it.
      </p>
      <div className="ci-form-footer">
        <button className="button primary" disabled={pending || companies.length === 0}>
          {pending ? "Capturing…" : "Capture evidence"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function ApiActionButton({
  endpoint,
  body,
  children,
  pendingLabel = "Working…",
  success = "Done.",
  className = "button secondary",
  redirectResult,
  method,
}: {
  endpoint: string;
  body?: Record<string, unknown>;
  children: ReactNode;
  pendingLabel?: string;
  success?: string;
  className?: string;
  redirectResult?: {
    key: string;
    prefix: string;
  };
  method?: string;
}) {
  const { act, pending, message, tone } = useApiAction();
  const redirect = redirectResult
    ? (result: ActionResult) => {
        const value = result[redirectResult.key];
        return typeof value === "string" ? `${redirectResult.prefix}${value}` : null;
      }
    : undefined;
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() => void act(endpoint, body, { success, redirect, method })}
      >
        {pending ? pendingLabel : children}
      </button>
      <StatusMessage message={message} tone={tone} />
    </div>
  );
}

export function ClassificationForm({
  evidenceId,
  selectedLabels,
}: {
  evidenceId: string;
  selectedLabels: string[];
}) {
  const { act, pending, message, tone } = useApiAction();
  const selected = new Set(selectedLabels);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/evidence/${evidenceId}/classifications`,
      { slugs: form.getAll("slugs") },
      { success: "Classification correction saved." },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-taxonomy-grid">
        {CI_TAXONOMY.map(([slug, label]) => (
          <label className="ci-check" key={slug}>
            <input
              type="checkbox"
              name="slugs"
              value={slug}
              defaultChecked={selected.has(label)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <div className="ci-form-footer">
        <button className="button secondary" disabled={pending}>
          {pending ? "Saving…" : "Save correction"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function InsightFeedbackForm({ insightId }: { insightId: string }) {
  const { act, pending, message, tone } = useApiAction();
  const [helpful, setHelpful] = useState<boolean | null>(null);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (helpful == null) return;
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/insights/${insightId}/feedback`,
      { helpful, comment: form.get("comment") },
      { success: "Feedback saved and shared with the reasoning router when available." },
    );
  }
  return (
    <form className="ci-form ci-form--compact" onSubmit={submit}>
      <fieldset>
        <legend>Was this insight useful?</legend>
        <div className="ci-feedback-choice">
          <button
            type="button"
            className={helpful === true ? "active" : ""}
            onClick={() => setHelpful(true)}
          >
            Helpful
          </button>
          <button
            type="button"
            className={helpful === false ? "active" : ""}
            onClick={() => setHelpful(false)}
          >
            Not helpful
          </button>
        </div>
      </fieldset>
      <label>
        <span>Context or correction</span>
        <textarea name="comment" rows={3} maxLength={1000} />
      </label>
      <div className="ci-form-footer">
        <button className="button primary" disabled={pending || helpful == null}>
          {pending ? "Saving…" : "Save feedback"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function AnnotationForm({
  entityType,
  entityId,
}: {
  entityType: "evidence" | "insight";
  entityId: string;
}) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/annotations",
      { entityType, entityId, body: form.get("body") },
      { success: "Annotation added." },
    );
  }
  return (
    <form className="ci-form ci-form--compact" onSubmit={submit}>
      <label>
        <span>Add context without changing the source</span>
        <textarea name="body" required rows={3} maxLength={2000} />
      </label>
      <div className="ci-form-footer">
        <button className="button secondary" disabled={pending}>
          {pending ? "Adding…" : "Add annotation"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function CopyBriefButton({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button secondary"
      onClick={async () => {
        await navigator.clipboard.writeText(markdown);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2_000);
      }}
    >
      {copied ? "Copied" : "Copy Markdown"}
    </button>
  );
}
