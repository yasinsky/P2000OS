"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { DOSSIER_SECTIONS } from "../../lib/competitive-intelligence/dossier";
import { SCOPE_PARAM } from "../../lib/scope";
import { Modal } from "./interactive";
import { Button, buttonClass } from "./primitives";

// "Generate dossier": a deterministic Markdown export of the current scope.
// It reads stored insights, evidence and briefs only, so it costs no AI usage.
export function DossierDialog() {
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState<string[]>(DOSSIER_SECTIONS.map(([id]) => id));
  const scope = useSearchParams().get(SCOPE_PARAM);
  const params = new URLSearchParams({ sections: sections.join(",") });
  if (scope) params.set(SCOPE_PARAM, scope);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Generate dossier</Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Generate dossier"
        footer={
          <>
            <Button variant="outlined" onClick={() => setOpen(false)}>Cancel</Button>
            {sections.length ? (
              <a className={buttonClass("filled")} href={`/api/v1/competitive-intelligence/dossier?${params.toString()}`} download onClick={() => setOpen(false)}>Download Markdown</a>
            ) : <Button disabled>Download Markdown</Button>}
          </>
        }
      >
        <p className="text-sm text-ink-muted">A Markdown file of stored evidence, insights and briefs for the companies in the current scope. Nothing is generated or re-analysed.</p>
        <fieldset className="mt-4 space-y-2">
          <legend className="mb-1 text-xs font-medium text-ink-muted">Sections</legend>
          {DOSSIER_SECTIONS.map(([id, label]) => (
            <label key={id} className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={sections.includes(id)}
                onChange={(event) => setSections((current) => event.target.checked ? [...current, id] : current.filter((item) => item !== id))}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </Modal>
    </>
  );
}
