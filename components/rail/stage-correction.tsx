"use client";

import { useState, type FormEvent } from "react";
import { StatusMessage, useApiAction } from "../competitive-intelligence-actions";
import { CI_BUYING_STAGES } from "../../lib/competitive-intelligence/stage-prior";

/**
 * Buying-stage correction, shaped like ClassificationForm. Saving changes the stage
 * classification and records feedback; the evidence, the stored prior and the stored AI
 * result are never rewritten.
 */
export function StageCorrectionForm({ evidenceId, currentSlug }: { evidenceId: string; currentSlug: string | null }) {
  const { act, pending, message, tone } = useApiAction();
  const [value, setValue] = useState(currentSlug ?? "");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/evidence/${evidenceId}/stage`,
      { slug: value || null, reason: String(form.get("reason") ?? "") },
      { success: "Stage correction saved." },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit} aria-label="Content targeting stage correction">
      <div className="ci-taxonomy-grid">
        {CI_BUYING_STAGES.map(([slug, label]) => (
          <label className="ci-check" key={slug}>
            <input type="radio" name="stage" value={slug} checked={value === slug} onChange={() => setValue(slug)} />
            <span>{label}</span>
          </label>
        ))}
        <label className="ci-check">
          <input type="radio" name="stage" value="" checked={value === ""} onChange={() => setValue("")} />
          <span>No single stage</span>
        </label>
      </div>
      <label>
        <span>Why is it wrong? (optional, feeds the policy review)</span>
        <input name="reason" maxLength={500} placeholder="For example: this is a docs page, not pricing" />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button secondary" disabled={pending || value === (currentSlug ?? "")}>
          {pending ? "Saving…" : "Save stage correction"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}
