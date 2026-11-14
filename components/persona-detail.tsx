"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "./ui";
import { JOURNEY_STAGES, TOPICS, type Persona, type EvidenceReference, type Topic } from "@/lib/personas/types";
import { needsPersonaValidation, pendingDecisionLabel, personaWork, sharedKnowledge, validationClaimLabel } from "@/lib/personas/knowledge";
import { personaAvatar } from "@/lib/personas/avatar";
import { isBaselinePersonaId } from "@/lib/personas/origin";
import { PersonaDefinitionFields } from "./persona-definition-fields";
import { PersonaStageCrosswalk } from "./persona-stage-crosswalk";

export type AttachedPersonaEvidence = { sourceId?: string; evidenceId?: string; title: string; content: string };
function date(value: string) { return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
export function PersonaSourceReference({ source }: { source: EvidenceReference }) {
  const href = source.documentId.startsWith("market:") ? `/competitive-intelligence/evidence/${encodeURIComponent(source.documentId.slice(7))}`
    : source.documentId.startsWith("src-") ? `/personas/sources/${encodeURIComponent(source.documentId)}`
      : source.documentUrl && /^https?:\/\//.test(source.documentUrl) ? source.documentUrl : null;
  return <details className="persona-citation"><summary>{source.documentTitle}{source.page ? ` · p. ${source.page}` : ""}</summary>
    {source.section && <p>{source.section}</p>}<blockquote>{source.excerpt}</blockquote>
    {href && <a href={href} className="text-link" target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">Open source ↗</a>}
  </details>;
}
export function PersonaDetail({ initialPersona, attached }: { initialPersona: Persona; attached?: AttachedPersonaEvidence }) {
  const [persona, setPersona] = useState(initialPersona); const [tab, setTab] = useState("knowledge");
  const [editing, setEditing] = useState(false); const [archiving, setArchiving] = useState(false);
  const router = useRouter(); const params = useSearchParams(); const queue = params.get("queue") ?? "all";
  const [topic, setTopic] = useState("all"); const [adding, setAdding] = useState(Boolean(attached));
  const [target, setTarget] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [category, setCategory] = useState<Topic>("challenges");
  const [title, setTitle] = useState(""); const [after, setAfter] = useState("");
  const work = personaWork(persona); const pending = work.decisions;
  const shared = sharedKnowledge(persona);
  const readOnly = Boolean(persona.archivedAt);
  const baseline = isBaselinePersonaId(persona.id); const origin = baseline ? " · baseline" : "";
  function showQueue(value: string, clearAttachment = false) {
    setTab("knowledge"); setTopic("all");
    const next = new URLSearchParams(params.toString());
    if (clearAttachment) { next.delete("source"); next.delete("evidence"); }
    if (value === "all") next.delete("queue"); else next.set("queue", value);
    router.replace(`/personas/${persona.id}${next.size ? `?${next}` : ""}${value === "decisions" ? "#persona-decisions" : "#persona-knowledge"}`, { scroll: false });
  }
  async function save(body: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/v1/personas/${persona.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, revision: persona.revision }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error);
      setPersona(data.persona); return true;
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to save the update."); return false; } finally { setBusy(false); }
  }
  function chooseTarget(id: string) {
    const block = persona.blocks.find((b) => b.id === id); setTarget(id);
    setCategory(block?.category ?? "challenges"); setTitle(block?.title ?? ""); setAfter(block?.content ?? "");
  }
  return <div className="page-stack persona-page">
    <div className="back-row"><Link prefetch={false} href="/personas">← All personas</Link><span>Updated {date(persona.updatedAt)} · Version {persona.revision}</span></div>
    <div className="persona-detail-heading"><div><span className="persona-avatar persona-avatar-face" aria-hidden="true">{personaAvatar(persona)}</span><p className="eyebrow">{persona.roleGroup}</p><h1>{persona.title}</h1><p>{persona.summary}</p><div className="badge-row"><Badge tone={persona.hypothesis ? "warning" : "info"}>{persona.hypothesis ? "Hypothesis persona" : baseline ? "Imported baseline" : "Evidence-backed"}</Badge>{persona.kind === "user" && <Badge>End user</Badge>}{persona.roleInBuyingProcess.map((r) => <Badge key={r}>{r}</Badge>)}</div></div><div className="badge-row"><button disabled={busy || readOnly} className="button secondary" onClick={() => setEditing(!editing)} aria-expanded={editing}>{editing ? "Cancel correction" : "Edit definition"}</button><button disabled={busy || readOnly} className="button primary" onClick={() => setAdding(!adding)} aria-expanded={adding}>{adding ? "Close evidence form" : "+ Add evidence"}</button></div></div>
    {readOnly ? <section className="panel persona-knowledge"><h2>Archived persona</h2><p>Read-only reference. Knowledge, sources and pending decisions are preserved but excluded from active lenses and work totals. Restore to maintain this profile; do not recreate it.</p><button disabled={busy} className="button secondary" onClick={async () => { if (await save({ action: "restore" })) setNotice("Persona restored to the active library."); }}>Restore persona</button></section> : <div><button disabled={busy} className="text-link" aria-expanded={archiving} onClick={() => setArchiving(!archiving)}>{archiving ? "Cancel archiving" : "Archive persona…"}</button>{archiving && <form className="panel persona-form" onSubmit={async (event) => { event.preventDefault(); if (await save({ action: "archive" })) { setArchiving(false); setEditing(false); setAdding(false); setNotice("Persona archived. History preserved."); } }}><p>Archive removes this persona from active lenses and work totals, not from storage. Its ID, evidence and decisions remain available; no automatic merge or permanent deletion occurs.</p><label><input type="checkbox" required /> I confirm archiving this persona, including any pending work.</label><button className="button secondary" disabled={busy}>Confirm archive</button></form>}</div>}
    {editing && !readOnly && <form className="panel persona-form" onSubmit={async (event) => { event.preventDefault(); const fields = Object.fromEntries(new FormData(event.currentTarget)); if (await save({ ...fields, action: "edit" })) { setEditing(false); setNotice("Definition corrected. Knowledge, sources and decisions are unchanged."); } }}>
      <h2>Correct persona definition</h2><p>Correct this profile rather than creating a duplicate. Intentional variants can share a name; distinguish their segment or summary. No automatic merging occurs. Changing the definition does not validate its claims or journey mappings.</p><PersonaDefinitionFields persona={persona} /><button disabled={busy} className="button primary">{busy ? "Saving…" : "Save definition"}</button>
    </form>}
    <div className="persona-value-grid"><div><small>Primary challenge{origin}</small><p>{persona.primaryPainPoint || "Not captured yet"}</p></div><div><small>Value angle{origin}</small><p>{persona.primaryValueAngle || "Not captured yet"}</p></div><div><small>Knowledge coverage</small><strong>{shared.knowledge.length} / {persona.blocks.length}</strong><p>{readOnly ? "retained insights, not shared while archived" : "insights usable in connected modules"}</p></div></div>
    {error && <div role="alert" className="persona-error">{error} Your draft remains here. Reloading discards unsaved form input. <button className="button secondary" onClick={() => window.location.reload()}>Reload latest version</button></div>}
    {notice && <p role="status" className="persona-notice">{notice}</p>}
    {adding && !readOnly && <form className="panel persona-form" onSubmit={async (event) => {
      event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
      const ok = await save({ ...data, blockId: target || null, category, title, after, ...(attached?.sourceId ? { sourceId: attached.sourceId } : {}), ...(attached?.evidenceId ? { evidenceId: attached.evidenceId } : {}) });
      if (ok) { setAdding(false); setNotice("Evidence saved. Review the proposed update before it becomes shared knowledge."); showQueue("decisions", true); }
    }}><div><p className="eyebrow">Evidence → Review → Shared knowledge</p><h2>What did you learn?</h2><p>Record a claim and its source. Accepting it makes it available in Customer Journey and Market dossier.</p></div>
      <label>Update an existing insight or add a new one<select value={target} onChange={(e) => chooseTarget(e.target.value)}><option value="">New insight</option>{persona.blocks.map((b) => <option value={b.id} key={b.id}>{b.title}</option>)}</select></label>
      <div className="persona-form-grid"><label>Topic<select value={category} disabled={Boolean(target)} onChange={(e) => setCategory(e.target.value as Topic)}>{Object.entries(TOPICS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><label>Insight title<input required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></label></div>
      <label>Proposed knowledge<textarea required maxLength={6000} rows={3} value={after} onChange={(e) => setAfter(e.target.value)} placeholder="Describe the fact or interpretation and why it matters for this buyer." /></label>
      <div className="persona-form-grid"><label>Evidence relationship<select name="kind" defaultValue="observation"><option value="observation">Observed in the source</option><option value="inference">My interpretation</option><option value="conflict">Conflicts with current knowledge</option></select></label><label>Confidence<select name="confidence" defaultValue="medium"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label></div>
      <div className="persona-form-grid"><label>Source title<input name="sourceTitle" required maxLength={300} defaultValue={attached?.title ?? ""} readOnly={Boolean(attached)} placeholder="Customer interview · 24 September" /></label><label>Source URL (optional)<input name="sourceUrl" type="url" maxLength={2000} placeholder="https://…" disabled={Boolean(attached)} /></label></div>
      {attached && <details className="persona-citation"><summary>Read the attached source: {attached.title}</summary><pre className="persona-source-text">{attached.content}</pre></details>}
      <label>Supporting excerpt / research note<textarea name="excerpt" required maxLength={6000} rows={4} placeholder={attached ? "Paste an exact excerpt from the source above." : "Preserve the source wording or your interview notes."} /></label>
      <button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save for review"}</button>
    </form>}
    <nav className="badge-row" aria-label="Persona work queues">
      <button className="text-link" aria-pressed={queue === "all"} onClick={() => showQueue("all")}>All knowledge & decisions</button>
      <button className="text-link" aria-pressed={queue === "decisions"} onClick={() => showQueue("decisions")}>{pendingDecisionLabel(pending.length)}</button>
      <button className="text-link" aria-pressed={queue === "validation"} onClick={() => showQueue("validation")}>{validationClaimLabel(work.validation.length)}</button>
    </nav>
    {tab === "knowledge" && queue !== "validation" && <section id="persona-decisions" className="persona-review panel" aria-labelledby="persona-review-title">
      <div className="panel-header"><div><p className="eyebrow">Human review · proposal decisions</p><h2 id="persona-review-title">{pendingDecisionLabel(pending.length)}</h2><p>Each proposal needs accept or reject. Claims needing validation are separate research work, not additional decisions.</p></div></div>
      {pending.map((p) => <article key={p.id} className="persona-proposal">
        <div className="badge-row"><Badge tone={p.kind === "conflict" ? "danger" : "warning"}>{p.kind === "conflict" ? "Conflicting evidence" : p.kind === "inference" ? "Interpretation" : "Observation"}</Badge><Badge>{p.confidence} confidence</Badge><span>{date(p.createdAt)}</span></div>
        <h3>{p.title}</h3><div className="persona-diff"><div><small>Current knowledge</small><p>{p.before ?? "New insight — no existing knowledge replaced."}</p></div><div><small>Proposed update</small><p>{p.after}</p></div></div><PersonaSourceReference source={p.source} />
        <div className="persona-review-actions"><button disabled={busy || readOnly} className="button secondary" onClick={async () => { if (await save({ proposalId: p.id, decision: "rejected" })) setNotice("Update rejected. Source and decision remain in history."); }}>Reject</button><button disabled={busy || readOnly} className="button primary" onClick={async () => { if (await save({ proposalId: p.id, decision: "accepted" })) setNotice("Knowledge updated and available in Customer Journey and Market dossier."); }}>Accept update</button></div>
      </article>)}
      {!pending.length && <p>No pending decisions. Validation-needed claims remain in their separate queue.</p>}
    </section>}
    <nav className="persona-tabs" aria-label="Persona views">{[["knowledge", "Knowledge"], ["context", "ICP & stakeholders"], ["journey", "Buyer committee journey"], ["history", `Update history (${persona.proposals.length})`]].map(([key, label]) => <button className={tab === key ? "active" : ""} aria-pressed={tab === key} onClick={() => setTab(key)} key={key}>{label}</button>)}</nav>
    {tab === "knowledge" && queue !== "decisions" && <section id="persona-knowledge">
      <h2>{queue === "validation" ? validationClaimLabel(work.validation.length) : "Knowledge"}</h2>
      {queue === "validation" && <p>These claims are excluded from shared knowledge because they need review or lack a usable source. Propose a sourced update, then review that proposal; the claim remains here until resolved.</p>}
      <div className="persona-topics" aria-label="Filter knowledge by topic"><button className={topic === "all" ? "active" : ""} onClick={() => setTopic("all")} aria-pressed={topic === "all"}>All topics</button>{Object.entries(TOPICS).filter(([key]) => persona.blocks.some((b) => b.category === key && (queue !== "validation" || needsPersonaValidation(b)))).map(([key, label]) => <button className={topic === key ? "active" : ""} onClick={() => setTopic(key)} aria-pressed={topic === key} key={key}>{label}</button>)}</div>
      <div className="persona-knowledge-grid">{persona.blocks.filter((b) => (topic === "all" || b.category === topic) && (queue !== "validation" || needsPersonaValidation(b))).map((b) => <article className="panel persona-knowledge" key={b.id}>
        <div className="badge-row"><Badge tone={needsPersonaValidation(b) ? "warning" : "positive"}>{needsPersonaValidation(b) ? "Needs validation" : b.status === "accepted" ? "Accepted" : "Baseline"}</Badge><Badge>{b.confidence} confidence</Badge>{b.kind === "inference" && <Badge tone="warning">Interpretation</Badge>}{b.kind === "conflict" && <Badge>Conflict reviewed</Badge>}</div><p className="eyebrow">{TOPICS[b.category]}</p><h3>{b.title}</h3><p>{b.content}</p>{b.sources.map((s, i) => <PersonaSourceReference key={`${s.documentId}-${i}`} source={s} />)}
        <div className="persona-knowledge-footer"><small>Updated {date(b.lastUpdated)}</small><button disabled={busy || readOnly} className="text-link" onClick={() => { chooseTarget(b.id); setAdding(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Propose update ↗</button></div>
      </article>)}</div>
      {!persona.blocks.some((b) => (topic === "all" || b.category === topic) && (queue !== "validation" || needsPersonaValidation(b))) && <div className="empty-state"><strong>{queue === "validation" ? "No claims need validation in this view" : "No knowledge in this view"}</strong><p>Adjust the topic or add sourced evidence.</p></div>}
    </section>}
    {tab === "context" && <div className="persona-knowledge-grid"><section className="panel persona-knowledge"><p className="eyebrow">{baseline ? "Baseline context · validate for your market" : "Company context from your evidence"}</p><h2>Ideal customer profile</h2><p>{persona.icp.segment}</p><dl className="persona-definition">{Object.entries(persona.icp.companyCharacteristics).map(([key, value]) => <div key={key}><dt>{key.replace(/([A-Z])/g, " $1")}</dt><dd>{value}</dd></div>)}</dl></section><section className="panel persona-knowledge"><h2>Sales context</h2><dl className="persona-definition">{Object.entries(persona.icp.salesNotes).map(([key, value]) => <div key={key}><dt>{key.replace(/([A-Z])/g, " $1")}</dt><dd>{value}</dd></div>)}</dl><h3>People around the decision</h3><div className="badge-row">{persona.stakeholders.map((s) => <Badge key={s}>{s}</Badge>)}</div>{persona.icp.localizedVariations.map((s) => <p key={s}>{s}</p>)}</section></div>}
    {tab === "journey" && <><PersonaStageCrosswalk /><section className="panel persona-knowledge"><h2>Role in the buyer committee journey</h2><p>{persona.kind === "user" ? "End users are not mapped to purchase stages." : "Stage mappings are hypotheses to validate. Empty stages are knowledge gaps."}</p><ol className="persona-journey-list">{JOURNEY_STAGES.map(([id, label]) => { const step = persona.purchaseCycle.find((s) => s.stepId === id); return <li key={id}><strong>{label}</strong>{step ? <div><div className="badge-row">{step.roleBadges.map((r) => <Badge key={r}>{r}</Badge>)}</div><p>{step.contribution}</p></div> : <p className="muted">Contribution not mapped</p>}</li>; })}</ol>{!readOnly && <Link prefetch={false} className="text-link" href={`/customer-journey?persona=${persona.id}`}>Open Customer Journey layer ↗</Link>}</section></>}
    {tab === "history" && <section className="panel persona-knowledge"><h2>Evidence and decisions</h2><p>Every proposed update keeps its original claim, source, and review outcome.</p>{persona.proposals.map((p) => <article className="persona-history" key={p.id}><div className="badge-row"><Badge tone={p.status === "accepted" ? "positive" : p.status === "rejected" ? "neutral" : "warning"}>{p.status}</Badge><span>{date(p.decidedAt ?? p.createdAt)}</span></div><h3>{p.title}</h3>{p.before && <p><strong>Before:</strong> {p.before}</p>}<p><strong>Proposed:</strong> {p.after}</p><PersonaSourceReference source={p.source} /></article>)}{!persona.proposals.length && <p className="empty-state">No updates yet.</p>}</section>}
  </div>;
}
