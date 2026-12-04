"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { suggestAvatars } from "@/lib/personas/avatar";
import { JOURNEY_STAGES, TOPICS, type Topic } from "@/lib/personas/types";
import {
  EVIDENCE_TYPES, EVIDENCE_TYPE_KEYS, WIZARD_AI_MAX_CHARS, WIZARD_AI_MAX_COST_USD, WIZARD_STEPS, coverage,
  type DraftClaim, type EvidenceType, type WizardDraft, type WizardStep,
} from "@/lib/personas/wizard";
import { Badge } from "./ui";

const csv = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
const stepIndex = (step: WizardStep) => WIZARD_STEPS.findIndex(([id]) => id === step);

export function PersonaWizard({ initialDraft, takenAvatars, aiReady }: { initialDraft: WizardDraft | null; takenAvatars: string[]; aiReady: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState(initialDraft);
  const [step, setStep] = useState<WizardStep>(initialDraft?.step ?? "frame");
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [kind, setKind] = useState(initialDraft?.frame.kind ?? "buyer");
  // Uploads run one after another, each against the revision the previous one returned.
  const latest = useRef(initialDraft);
  // Chosen before the first request, so a repeated start finds the draft instead of creating a second one.
  const newDraftId = useRef<string>(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "");
  const buyer = (draft?.frame.kind ?? kind) === "buyer";
  const steps = WIZARD_STEPS.filter(([id]) => buyer || id !== "committee");
  const cover = coverage(draft?.sources ?? []);

  function accept(next: WizardDraft) { latest.current = next; setDraft(next); }
  /** The saved draft, so a change whose response was lost is read back instead of guessed at. */
  async function readBack(id: string): Promise<WizardDraft | null> {
    try {
      const response = await fetch(`/api/v1/personas/wizard/${id}`, { cache: "no-store" });
      return response.ok ? (await response.json() as { draft: WizardDraft }).draft : null;
    } catch { return null; }
  }
  async function call(body: Record<string, unknown>, label: string): Promise<WizardDraft | null> {
    const current = latest.current; if (!current) return null;
    setBusy(label); setError(""); setNotice("");
    let lost = false; let conflict = false;
    const send = async () => {
      const response = await fetch(`/api/v1/personas/wizard/${current.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, revision: current.revision }) });
      return { response, data: await response.json() };
    };
    try {
      let result: Awaited<ReturnType<typeof send>>;
      try { result = await send(); } catch (networkError) { lost = true; throw networkError; }
      const { response, data } = result;
      conflict = response.status === 409;
      if (!response.ok) throw new Error(data.error);
      if (data.persona) { router.push(`/personas/${data.persona.id}`); return current; }
      accept(data.draft); return data.draft as WizardDraft;
    } catch (failure) {
      if (lost && body.action === "publish") {
        // Publishing is safe to repeat: the server answers with the persona it already created.
        try {
          const { response, data } = await send();
          if (response.ok && data.persona) { router.push(`/personas/${data.persona.id}`); return current; }
        } catch { /* fall through to the read-back below */ }
      }
      if (lost || conflict) {
        const fresh = await readBack(current.id);
        if (fresh && fresh.revision > current.revision) {
          accept(fresh);
          setNotice(lost
            ? "The response was lost, so this screen was refreshed from the saved draft. Check it before you continue."
            : "This draft changed, so this screen now shows the saved version. If your change is missing, make it again.");
          return lost ? fresh : null;
        }
        if (lost) { setError("The request did not complete and nothing was saved. Try again."); return null; }
      }
      setError(failure instanceof Error ? failure.message : "The change could not be saved."); return null;
    } finally { setBusy(""); }
  }
  async function go(next: WizardStep) {
    if (!draft) return;
    setStep(next); window.scrollTo({ top: 0 });
    // Remember the furthest point so a resumed draft opens where the person left it.
    if (stepIndex(next) !== stepIndex(draft.step)) await call({ action: "step", step: next }, "");
  }
  const neighbour = (offset: number) => steps[Math.max(0, Math.min(steps.length - 1, steps.findIndex(([id]) => id === step) + offset))][0];

  async function saveFrame(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (draft) { if (await call({ ...fields, action: "frame" }, "Saving…")) setStep("plan"); return; }
    setBusy("Saving…"); setError("");
    try {
      let started: WizardDraft | null = null;
      try {
        const response = await fetch("/api/v1/personas/wizard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, ...(newDraftId.current ? { draftId: newDraftId.current } : {}) }) });
        const data = await response.json(); if (!response.ok) throw new Error(data.error);
        started = data.draft;
      } catch (failure) {
        // A lost response may still have started the draft: look for it before asking the person to try again.
        started = newDraftId.current ? await readBack(newDraftId.current) : null;
        if (!started) throw failure;
        setNotice("The response was lost, but the draft had been started. Carrying on with it.");
      }
      if (started) { accept(started); setStep("plan"); window.history.replaceState(null, "", `/personas/new?draft=${started.id}`); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The draft could not be started."); } finally { setBusy(""); }
  }

  async function upload(parts: Record<string, string | File>[], evidenceType: string, cvConsent: boolean) {
    setError(""); setNotice(""); const failures: string[] = []; let added = 0;
    for (const [index, part] of parts.entries()) {
      const current = latest.current; if (!current) break;
      setBusy(`Reading ${index + 1} of ${parts.length}…`);
      const form = new FormData();
      for (const [key, value] of Object.entries(part)) form.set(key, value);
      form.set("revision", String(current.revision)); form.set("evidenceType", evidenceType); form.set("cvConsent", cvConsent ? "yes" : "no");
      let lost = false; let conflict = false;
      try {
        let response: Response; let data: { draft: WizardDraft; error?: string };
        try { response = await fetch(`/api/v1/personas/wizard/${current.id}/sources`, { method: "POST", body: form }); data = await response.json(); } catch (networkError) { lost = true; throw networkError; }
        conflict = response.status === 409;
        if (!response.ok) throw new Error(data.error);
        accept(data.draft); added += 1;
      } catch (failure) {
        // The document may have been saved even though the answer never arrived: read the draft back and carry on with its revision.
        const fresh = lost || conflict ? await readBack(current.id) : null;
        if (fresh && fresh.sources.length > current.sources.length) { accept(fresh); added += 1; continue; }
        failures.push(lost ? "A document did not finish uploading and nothing was saved. Try it again." : failure instanceof Error ? failure.message : "A document could not be read.");
      }
    }
    setBusy("");
    if (added) setNotice(`${added} document${added === 1 ? "" : "s"} added. Check the type of each below.`);
    if (failures.length) setError([...new Set(failures)].join(" "));
  }

  return <div className="persona-wizard">
    <ol className="persona-wizard-steps" aria-label="Persona wizard steps">{steps.map(([id, label], index) => {
      const reachable = Boolean(draft) || id === "frame";
      return <li key={id} className={id === step ? "active" : ""}><button disabled={!reachable || Boolean(busy)} aria-current={id === step ? "step" : undefined} onClick={() => go(id)}><span>{index + 1}</span>{label}</button></li>;
    })}</ol>
    {error && <p role="alert" className="persona-error">{error}</p>}
    {notice && <p role="status" className="persona-notice">{notice}</p>}

    {step === "frame" && <form className="panel persona-form" onSubmit={saveFrame}>
      <div><h2>Who is this persona?</h2><p>Name the role and the kind of company they work in. Everything else comes from the evidence you add next.</p></div>
      <fieldset className="persona-wizard-kind"><legend>Persona kind</legend>
        <label><input type="radio" name="kind" value="buyer" checked={kind === "buyer"} onChange={() => setKind("buyer")} /><span><strong>Buyer</strong>Sits on the buying committee: decides, signs, evaluates or influences the purchase.</span></label>
        <label><input type="radio" name="kind" value="user" checked={kind === "user"} onChange={() => setKind("user")} /><span><strong>End user</strong>Works in the product day to day but does not buy it. No buying roles or purchase stages.</span></label>
      </fieldset>
      <div className="persona-form-grid">
        <label>Role and name<input name="title" required maxLength={140} defaultValue={draft?.frame.title} placeholder="Head of Accounting, Max" /><small>A first name makes the persona easier to refer to.</small></label>
        <label>Role group<input name="roleGroup" required maxLength={100} defaultValue={draft?.frame.roleGroup} placeholder="Group accounting" /></label>
      </div>
      <label>Ideal customer segment<input name="segment" required maxLength={1000} defaultValue={draft?.frame.segment} placeholder="Listed mid-cap companies with cross-border reporting" /></label>
      <div className="persona-form-grid">
        <label>Region (optional)<input name="region" maxLength={120} defaultValue={draft?.frame.region} placeholder="DACH" /></label>
        <label>Industry (optional)<input name="vertical" maxLength={120} defaultValue={draft?.frame.vertical} placeholder="Manufacturing" /></label>
      </div>
      <button className="button primary" disabled={Boolean(busy)}>{busy || (draft ? "Save and continue" : "Start persona")}</button>
    </form>}

    {draft && step === "plan" && <section className="panel persona-form">
      <div><h2>What to collect for {draft.frame.title}</h2><p>A persona is only as good as the documents behind it. These are the amounts that make patterns visible; below the minimum the persona is published as a hypothesis.</p></div>
      <table className="persona-wizard-table"><thead><tr><th>Evidence</th><th>What it tells you</th><th>Minimum</th><th>Aim for</th><th>Added</th></tr></thead>
        <tbody>{cover.rows.map((row) => <tr key={row.type}><td><strong>{row.label}</strong><small>{EVIDENCE_TYPES[row.type].hint}</small></td><td>{EVIDENCE_TYPES[row.type].feeds}</td><td>{row.minimum || "Optional"}</td><td>{row.target}</td><td>{row.count}</td></tr>)}</tbody></table>
      <p>Use documents about people and companies in <strong>{draft.frame.segment}</strong>{draft.frame.region ? `, ${draft.frame.region}` : ""}. Mixing in other segments blurs the persona.</p>
      <Nav onNext={() => go("upload")} onBack={() => go("frame")} busy={busy} next="Add documents" />
    </section>}

    {draft && step === "upload" && <UploadStep draft={draft} busy={busy} onUpload={upload}
      onTag={(sourceId, evidenceType) => { const source = draft.sources.find((item) => item.id === sourceId)!; return call({ action: "tagSource", sourceId, evidenceType, region: source.region, vertical: source.vertical }, "Saving…"); }}
      onRemove={(sourceId) => call({ action: "removeSource", sourceId }, "Removing…")}
      nav={<Nav onNext={() => go("check")} onBack={() => go("plan")} busy={busy} next="Check the sample" disabled={!draft.sources.length} />} />}

    {draft && step === "check" && <section className="panel persona-form">
      <div><h2>Is the sample big enough?</h2><p>{cover.meetsMinimum ? "The minimum is met for every evidence type." : `Still short: ${cover.shortfalls.join(", ")}.`}</p></div>
      <ul className="persona-wizard-coverage">{cover.rows.map((row) => <li key={row.type}>
        <div><strong>{row.label}</strong><span>{row.count} of {row.target}{row.minimum ? ` · minimum ${row.minimum}` : " · optional"}</span></div>
        <div className="persona-wizard-meter" role="img" aria-label={`${row.count} of ${row.target} ${row.label}`}><span className={row.state} style={{ width: `${Math.min(100, (row.count / row.target) * 100)}%` }} /></div>
      </li>)}</ul>
      {!cover.meetsMinimum && <p className="persona-wizard-callout">You can continue. The persona will be labelled <strong>Hypothesis</strong> until the minimum is met; add documents later from the persona page.</p>}
      <Nav onNext={() => go("draft")} onBack={() => go("upload")} busy={busy} next="Continue to AI draft" backLabel="Add more documents" />
    </section>}

    {draft && step === "draft" && <section className="panel persona-form">
      <div><h2>Draft the persona with AI</h2><p>The model reads your documents and proposes claims. Each claim must quote the document it comes from; claims whose quote is not found word for word are discarded before you see them. Nothing becomes knowledge until you accept it.</p></div>
      <dl className="persona-definition">
        <div><dt>What is sent</dt><dd>{draft.sources.length} document{draft.sources.length === 1 ? "" : "s"}, about {Math.min(WIZARD_AI_MAX_CHARS, draft.sources.reduce((sum, source) => sum + Math.min(source.chars, EVIDENCE_TYPES[source.evidenceType].aiChars), 0)).toLocaleString("en-GB")} characters. Long documents are cut to their opening part. CVs are sent without names or contact details.</dd></div>
        <div><dt>Where it goes</dt><dd>The AI provider chosen by this workspace&apos;s routing, on your own provider key if you connected one, otherwise the shared allowance.</dd></div>
        <div><dt>Cost</dt><dd>At most ${WIZARD_AI_MAX_COST_USD.toFixed(2)} per run; a run that would cost more is refused, not charged.</dd></div>
        {draft.ai && <div><dt>Last run</dt><dd>{new Date(draft.ai.ranAt).toLocaleString("en-GB")} · {draft.claims.length} claims{draft.ai.costUsd != null ? ` · $${draft.ai.costUsd.toFixed(3)}` : ""}{draft.ai.model ? ` · ${draft.ai.model}` : ""}</dd></div>}
      </dl>
      {!aiReady && <p className="persona-wizard-callout">No AI provider is available in this workspace. Connect a key under Settings, Provider keys, or skip this step and write the persona yourself.</p>}
      {draft.claims.length > 0 && <p className="persona-wizard-callout">Running again replaces the current {draft.claims.length} claims and your decisions on them.</p>}
      <div className="persona-wizard-nav"><button className="button secondary" disabled={Boolean(busy)} onClick={() => go("upload")}>Back</button>
        <button className="button secondary" disabled={Boolean(busy)} onClick={() => go("review")}>{draft.claims.length ? "Keep current draft" : "Skip, write it myself"}</button>
        <button className="button primary" disabled={Boolean(busy) || !draft.sources.length || !aiReady} onClick={async () => { if (await call({ action: "draft" }, "Reading documents… this can take up to three minutes")) { setStep("review"); window.scrollTo({ top: 0 }); } }}>{busy || (draft.claims.length ? "Run again" : "Draft with AI")}</button></div>
    </section>}

    {draft && step === "review" && <ReviewStep key={draft.ai?.ranAt ?? "manual"} draft={draft} busy={busy} buyer={buyer} takenAvatars={takenAvatars}
      onClaim={(claim, change) => call({ action: "claim", claimId: claim.id, ...change }, "Saving…")}
      onProfile={(profile) => call({ action: "profile", roles: draft.profile.roles, stakeholders: draft.profile.stakeholders, purchaseCycle: draft.profile.purchaseCycle, ...profile }, "Saving…")}
      nav={(save) => <Nav onNext={async () => { if (await save()) go(neighbour(1)); }} onBack={() => go("draft")} busy={busy} next={buyer ? "Buying committee" : "Avatar & publish"} />} />}

    {draft && step === "committee" && buyer && <CommitteeStep draft={draft} busy={busy}
      onSave={async (profile) => { if (await call({ action: "profile", summary: draft.profile.summary, primaryPainPoint: draft.profile.primaryPainPoint, primaryValueAngle: draft.profile.primaryValueAngle, ...profile }, "Saving…")) go("publish"); }}
      onBack={() => go("review")} />}

    {draft && step === "publish" && <section className="panel persona-form">
      <div><h2>Give {draft.frame.title} a face</h2><p>Only a visual marker to tell personas apart in lists. It says nothing about who the persona is.</p></div>
      <div className="persona-wizard-faces" role="radiogroup" aria-label="Avatar">{suggestAvatars(draft.id, takenAvatars, 12).map((face) =>
        <button key={face} role="radio" aria-checked={draft.avatar === face} className={draft.avatar === face ? "active" : ""} disabled={Boolean(busy)} onClick={() => call({ action: "avatar", avatar: face }, "Saving…")}>{face}</button>)}</div>
      <Summary draft={draft} />
      <div className="persona-wizard-nav"><button className="button secondary" disabled={Boolean(busy)} onClick={() => go(neighbour(-1))}>Back</button>
        <button className="button primary" disabled={Boolean(busy) || !draft.avatar || !draft.profile.summary.trim()} onClick={() => call({ action: "publish" }, "Publishing…")}>{busy || "Publish persona"}</button></div>
      {!draft.profile.summary.trim() && <p>Add a summary in Review before publishing.</p>}
    </section>}

    {draft && <p className="persona-footnote">Saved automatically. <Link prefetch={false} href="/personas">Leave and resume later</Link> · <button className="text-link" disabled={Boolean(busy)} onClick={async () => {
      if (!window.confirm("Discard this draft and delete the documents uploaded for it?")) return;
      const response = await fetch(`/api/v1/personas/wizard/${draft.id}`, { method: "DELETE" });
      if (response.ok) router.push("/personas"); else setError("The draft could not be discarded.");
    }}>Discard draft</button></p>}
  </div>;
}

function Nav({ onNext, onBack, busy, next, disabled, backLabel = "Back" }: { onNext: () => void; onBack: () => void; busy: string; next: string; disabled?: boolean; backLabel?: string }) {
  return <div className="persona-wizard-nav"><button type="button" className="button secondary" disabled={Boolean(busy)} onClick={onBack}>{backLabel}</button><button type="button" className="button primary" disabled={Boolean(busy) || disabled} onClick={onNext}>{busy || next}</button></div>;
}

function UploadStep({ draft, busy, onUpload, onTag, onRemove, nav }: {
  draft: WizardDraft; busy: string; nav: ReactNode;
  onUpload: (parts: Record<string, string | File>[], evidenceType: string, cvConsent: boolean) => Promise<void>;
  onTag: (sourceId: string, evidenceType: EvidenceType) => unknown; onRemove: (sourceId: string) => unknown;
}) {
  const [type, setType] = useState("auto"); const [consent, setConsent] = useState(false); const [mode, setMode] = useState<"file" | "link" | "text">("file");
  const needsConsent = (type === "cv" || type === "auto") && !consent;
  return <section className="panel persona-form">
    <div><h2>Add documents</h2><p>PDF, Word (.docx), Markdown, text, PowerPoint or email files up to 8 MB each. Upload several at once.</p></div>
    <div className="persona-form-grid">
      <label>These documents are<select value={type} onChange={(event) => setType(event.target.value)}><option value="auto">Mixed: detect each one</option>{EVIDENCE_TYPE_KEYS.map((key) => <option key={key} value={key}>{EVIDENCE_TYPES[key].label}</option>)}</select></label>
      <label>Add as<select value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}><option value="file">Files</option><option value="link">A public link</option><option value="text">Pasted text</option></select></label>
    </div>
    {(type === "cv" || type === "auto") && <label className="persona-wizard-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>I may use these CVs and profiles for persona research. Names, emails, phone numbers, addresses and profile links are removed before a CV is stored, the original file is not kept, and CVs are never shown to other workspaces.</span></label>}
    {mode === "file" && <label className="persona-wizard-drop">Choose files<input type="file" multiple accept=".pdf,.docx,.md,.txt,.pptx,.eml" disabled={Boolean(busy)} onChange={async (event) => {
      const files = [...(event.target.files ?? [])]; event.target.value = "";
      if (files.length) await onUpload(files.map((file) => ({ file })), type, consent);
    }} /><small>{needsConsent ? "CVs are skipped until the box above is ticked." : busy || "Each file is converted to text here; nothing is sent to AI at this step."}</small></label>}
    {mode === "link" && <form className="persona-wizard-inline" onSubmit={async (event) => { event.preventDefault(); const form = event.currentTarget; const url = String(new FormData(form).get("url")); await onUpload([{ url }], type === "auto" ? "company_report" : type, consent); form.reset(); }}>
      <label>Link to a public report or page<input name="url" type="url" required placeholder="https://company.com/investors/annual-report-2025.pdf" /></label><button className="button secondary" disabled={Boolean(busy)}>{busy || "Fetch"}</button></form>}
    {mode === "text" && <form className="persona-form" onSubmit={async (event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); await onUpload([{ title: String(data.get("title")), text: String(data.get("text")) }], type === "auto" ? "interview_notes" : type, consent); form.reset(); }}>
      <label>Title<input name="title" required maxLength={200} placeholder="Customer interview, 12 November" /></label><label>Text<textarea name="text" required rows={8} minLength={200} /></label><button className="button secondary" disabled={Boolean(busy)}>{busy || "Add text"}</button></form>}
    {draft.sources.length > 0 && <table className="persona-wizard-table"><thead><tr><th>Document</th><th>Type</th><th>Size</th><th /></tr></thead>
      <tbody>{draft.sources.map((source) => <tr key={source.id}>
        <td><strong>{source.title}</strong><small>{source.evidenceType === "cv" ? `${source.redactions} identifier${source.redactions === 1 ? "" : "s"} removed · original not kept` : source.fileName ?? "Text"}</small></td>
        <td><select aria-label={`Type of ${source.title}`} value={source.evidenceType} disabled={Boolean(busy)} onChange={(event) => onTag(source.id, event.target.value as EvidenceType)}>{EVIDENCE_TYPE_KEYS.map((key) => <option key={key} value={key}>{EVIDENCE_TYPES[key].label}</option>)}</select></td>
        <td>{source.chars.toLocaleString("en-GB")} chars</td>
        <td><Link prefetch={false} className="text-link" href={`/personas/sources/${source.id}`} target="_blank">Read</Link> · <button className="text-link" disabled={Boolean(busy)} onClick={() => onRemove(source.id)}>Remove</button></td>
      </tr>)}</tbody></table>}
    {nav}
  </section>;
}

function ReviewStep({ draft, busy, buyer, takenAvatars, onClaim, onProfile, nav }: {
  draft: WizardDraft; busy: string; buyer: boolean; takenAvatars: string[];
  onClaim: (claim: DraftClaim, change: { decision: DraftClaim["decision"]; title?: string; content?: string }) => unknown;
  onProfile: (profile: { summary: string; primaryPainPoint: string; primaryValueAngle: string }) => Promise<WizardDraft | null>;
  nav: (save: () => Promise<boolean>) => ReactNode;
}) {
  const [summary, setSummary] = useState(draft.profile.summary); const [pain, setPain] = useState(draft.profile.primaryPainPoint); const [value, setValue] = useState(draft.profile.primaryValueAngle);
  const [editing, setEditing] = useState<string | null>(null); const [text, setText] = useState("");
  const dirty = summary !== draft.profile.summary || pain !== draft.profile.primaryPainPoint || value !== draft.profile.primaryValueAngle;
  const save = async () => !dirty || Boolean(await onProfile({ summary, primaryPainPoint: pain, primaryValueAngle: value }));
  const sourceTitle = (id: string) => draft.sources.find((source) => source.id === id)?.title ?? "Removed document";
  const all = (Object.keys(TOPICS) as Topic[]).map((topic) => ({ topic, claims: draft.claims.filter((claim) => claim.category === topic) }));
  const topics = all.filter((entry) => entry.claims.length); const empty = all.filter((entry) => !entry.claims.length);
  const counts = { accepted: draft.claims.filter((claim) => claim.decision === "accepted").length, rejected: draft.claims.filter((claim) => claim.decision === "rejected").length };
  const face = draft.avatar || suggestAvatars(draft.id, takenAvatars, 1)[0];
  return <section className="persona-wizard-review">
    <div className="panel persona-form">
      <div className="persona-wizard-model"><span className="persona-avatar persona-avatar-face" aria-hidden="true">{face}</span><div><p className="eyebrow">{draft.frame.roleGroup} · {buyer ? "Buyer" : "End user"}</p><h2>{draft.frame.title}</h2><p>{draft.frame.segment}</p></div></div>
      <label>Summary<textarea rows={3} maxLength={2000} value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="Who this role is and what they are accountable for." /></label>
      <div className="persona-form-grid"><label>Primary challenge<textarea rows={2} maxLength={600} value={pain} onChange={(event) => setPain(event.target.value)} /></label><label>Value angle<textarea rows={2} maxLength={600} value={value} onChange={(event) => setValue(event.target.value)} /></label></div>
      {draft.ai && <p>{draft.claims.length} proposed claims · {counts.accepted} accepted · {counts.rejected} rejected · {draft.claims.length - counts.accepted - counts.rejected} undecided.{draft.ai.claimsDropped ? ` ${draft.ai.claimsDropped} more ${draft.ai.claimsDropped === 1 ? "was discarded because its quote was" : "were discarded because their quotes were"} not found in the document.` : ""}{draft.ai.note ? ` ${draft.ai.note}` : ""} Undecided claims stay in the persona&apos;s review queue after publishing.</p>}
      {!draft.claims.length && <p>No claims drafted. You can publish the persona as a hypothesis and add evidence from its page.</p>}
    </div>
    {topics.map(({ topic, claims }) => <div className="panel persona-wizard-topic" key={topic}>
      <h3>{TOPICS[topic]} <small>{claims.length} claim{claims.length === 1 ? "" : "s"}</small></h3>
      {claims.map((claim) => <article key={claim.id} className={`persona-wizard-claim ${claim.decision}`}>
        <div className="badge-row"><Badge tone={claim.kind === "observation" ? "info" : "warning"}>{claim.kind === "observation" ? "Stated in source" : "Interpretation"}</Badge><Badge>{claim.confidence} confidence</Badge>{claim.decision !== "pending" && <Badge tone={claim.decision === "accepted" ? "positive" : "neutral"}>{claim.decision}</Badge>}</div>
        <h4>{claim.title}</h4>
        {editing === claim.id ? <label>Claim<textarea rows={3} maxLength={6000} value={text} onChange={(event) => setText(event.target.value)} /></label> : <p>{claim.content}</p>}
        <details className="persona-citation"><summary>{sourceTitle(claim.sourceId)}</summary><blockquote>{claim.excerpt}</blockquote><Link prefetch={false} className="text-link" href={`/personas/sources/${claim.sourceId}`} target="_blank">Open source ↗</Link></details>
        <div className="persona-review-actions">
          {editing === claim.id
            ? <><button className="button secondary" onClick={() => setEditing(null)}>Cancel</button><button className="button primary" disabled={Boolean(busy) || !text.trim()} onClick={async () => { await onClaim(claim, { decision: "accepted", content: text.trim() }); setEditing(null); }}>Save and accept</button></>
            : <><button className="button secondary" disabled={Boolean(busy)} onClick={() => { setEditing(claim.id); setText(claim.content); }}>Edit</button>
              <button className="button secondary" disabled={Boolean(busy)} aria-pressed={claim.decision === "rejected"} onClick={() => onClaim(claim, { decision: claim.decision === "rejected" ? "pending" : "rejected" })}>{claim.decision === "rejected" ? "Undo reject" : "Reject"}</button>
              <button className="button primary" disabled={Boolean(busy)} aria-pressed={claim.decision === "accepted"} onClick={() => onClaim(claim, { decision: claim.decision === "accepted" ? "pending" : "accepted" })}>{claim.decision === "accepted" ? "Undo accept" : "Accept"}</button></>}
        </div>
      </article>)}
    </div>)}
    {empty.length > 0 && <div className="panel persona-wizard-topic"><h3>No evidence yet</h3><p className="persona-wizard-gaps">{empty.map((entry) => TOPICS[entry.topic]).join(" · ")}. These topics stay empty until a document supports them; add evidence from the persona page later.</p></div>}
    <div className="panel persona-form">{nav(save)}</div>
  </section>;
}

function CommitteeStep({ draft, busy, onSave, onBack }: {
  draft: WizardDraft; busy: string; onBack: () => void;
  onSave: (profile: { roles: string[]; stakeholders: string[]; purchaseCycle: WizardDraft["profile"]["purchaseCycle"] }) => unknown;
}) {
  const [roles, setRoles] = useState(draft.profile.roles.join(", ")); const [stakeholders, setStakeholders] = useState(draft.profile.stakeholders.join(", "));
  const [stages, setStages] = useState(() => Object.fromEntries(JOURNEY_STAGES.map(([id]) => {
    const stage = draft.profile.purchaseCycle.find((item) => item.stepId === id);
    return [id, { roles: stage?.roleBadges.join(", ") ?? "", contribution: stage?.contribution ?? "" }];
  })));
  return <form className="panel persona-form" onSubmit={(event) => {
    event.preventDefault();
    onSave({ roles: csv(roles), stakeholders: csv(stakeholders),
      purchaseCycle: JOURNEY_STAGES.filter(([id]) => stages[id].contribution.trim()).map(([id]) => ({ stepId: id, roleBadges: csv(stages[id].roles), contribution: stages[id].contribution.trim() })) });
  }}>
    <div><h2>{draft.frame.title} on the buying committee</h2><p>{draft.ai ? "Suggested from your documents. " : ""}These are working assumptions: they are shown as hypotheses in Customer Journey until you validate them. Leave a stage empty where this role plays no part.</p></div>
    <div className="persona-form-grid">
      <label>Buying roles, separated by commas<input required value={roles} onChange={(event) => setRoles(event.target.value)} placeholder="decision-maker, budget owner" /></label>
      <label>Other people around the decision<input value={stakeholders} onChange={(event) => setStakeholders(event.target.value)} placeholder="CFO, Procurement, IT Security" /></label>
    </div>
    <table className="persona-wizard-table"><thead><tr><th>Purchase stage</th><th>Role at this stage</th><th>Contribution</th></tr></thead>
      <tbody>{JOURNEY_STAGES.map(([id, label]) => <tr key={id}><td><strong>{label}</strong></td>
        <td><input aria-label={`Role at ${label}`} value={stages[id].roles} maxLength={120} onChange={(event) => setStages({ ...stages, [id]: { ...stages[id], roles: event.target.value } })} /></td>
        <td><input aria-label={`Contribution at ${label}`} value={stages[id].contribution} maxLength={600} onChange={(event) => setStages({ ...stages, [id]: { ...stages[id], contribution: event.target.value } })} placeholder="Not involved" /></td></tr>)}</tbody></table>
    <div className="persona-wizard-nav"><button type="button" className="button secondary" disabled={Boolean(busy)} onClick={onBack}>Back</button><button className="button primary" disabled={Boolean(busy)}>{busy || "Save and continue"}</button></div>
  </form>;
}

function Summary({ draft }: { draft: WizardDraft }) {
  const cover = coverage(draft.sources); const accepted = draft.claims.filter((claim) => claim.decision === "accepted").length;
  const pending = draft.claims.filter((claim) => claim.decision === "pending").length;
  const hypothesis = !cover.meetsMinimum || !accepted;
  return <dl className="persona-definition">
    <div><dt>Published as</dt><dd>{hypothesis ? `Hypothesis: ${!accepted ? "no accepted claims yet" : `still short of ${cover.shortfalls.join(", ")}`}.` : "Evidence-backed persona."}</dd></div>
    <div><dt>Knowledge</dt><dd>{accepted} accepted claim{accepted === 1 ? " becomes" : "s become"} shared knowledge; {pending} undecided wait{pending === 1 ? "s" : ""} in the review queue.</dd></div>
    <div><dt>Documents</dt><dd>{draft.sources.length} kept in the source library, linked to this persona.</dd></div>
  </dl>;
}
