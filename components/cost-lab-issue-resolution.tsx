"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import {
  getCostLabResolutionGuide,
  type CostLabResolutionGuide,
} from "../lib/cost-lab-resolution-guide";
import type { Issue } from "../lib/types";

function formEntries(form: FormData) {
  return [...form.entries()]
    .map(([name, value]) => [name, String(value).trim()] as const)
    .filter(([, value]) => value);
}

function label(name: string) {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (character) => character.toUpperCase());
}

export function buildCostLabResolutionBrief(
  issue: Issue,
  guide: CostLabResolutionGuide,
  values: ReadonlyArray<readonly [string, string]>,
) {
  const inputs = values.length
    ? values.map(([name, value]) => `- ${label(name)}: ${value}`).join("\n")
    : "- No additional operator input required.";
  const steps = guide.steps.map((step, index) => `${index + 1}. ${step}`).join("\n");
  return [
    `Cost Lab resolution brief · ${issue.id}`,
    `Issue: ${issue.title}`,
    `Type: ${issue.type}`,
    `Provider / workflow: ${issue.provider} / ${issue.workflow}`,
    issue.eventId ? `Affected event: ${issue.eventId}` : "Affected event: Not event-specific",
    "",
    "Operator input",
    inputs,
    "",
    "Required steps",
    steps,
    "",
    `Completion check: ${guide.completionCheck}`,
    "",
    "Control: Apply database or runtime changes through the reviewed migration/deployment workflow. Preparing this brief does not change Cost Lab data or close the issue.",
  ].join("\n");
}

function RateInputs({ issue }: { issue: Issue }) {
  return <>
    <div className="issue-resolution-fields two-up">
      <label><span>Provider model ID</span><input name="providerModelId" defaultValue={issue.model ?? ""} required /></label>
      <label><span>Product / display name</span><input name="productName" defaultValue={issue.model ?? ""} required /></label>
      <label><span>Billing unit</span><select name="billingUnit" defaultValue="per million tokens"><option>per million tokens</option><option>per request</option><option>per page</option><option>per search</option><option>per credit</option><option>per browser minute</option></select></label>
      <label><span>Effective from</span><input name="effectiveFrom" type="date" defaultValue={(issue.eventTimestamp ?? issue.detectedAt).slice(0, 10)} required /></label>
    </div>
    <div className="issue-resolution-fields rate-values">
      <label><span>Input USD</span><input name="inputRateUsd" type="number" min="0" step="any" defaultValue="0" required /></label>
      <label><span>Cached input USD</span><input name="cachedInputRateUsd" type="number" min="0" step="any" defaultValue="0" required /></label>
      <label><span>Output USD</span><input name="outputRateUsd" type="number" min="0" step="any" defaultValue="0" required /></label>
      <label><span>Reasoning USD</span><input name="reasoningRateUsd" type="number" min="0" step="any" defaultValue="0" required /></label>
      <label><span>Unit price USD</span><input name="unitRateUsd" type="number" min="0" step="any" defaultValue="0" required /></label>
    </div>
    <p className="issue-form-help">Rates are USD per selected billing unit. Keep unused dimensions at 0; zero-cost plans are valid but should be explained in the source note.</p>
    <div className="issue-resolution-fields two-up">
      <label><span>Official pricing URL</span><input name="sourceUrl" type="url" placeholder="https://provider.example/pricing" required /></label>
      <label><span>Source note</span><input name="sourceNote" minLength={10} placeholder="Plan, tier, and what was verified" required /></label>
    </div>
  </>;
}

function ExchangeRateInputs({ issue }: { issue: Issue }) {
  return <div className="issue-resolution-fields two-up">
    <label><span>USD → SEK rate</span><input name="usdToSekRate" type="number" min="0.000001" step="any" placeholder="9.42" required /></label>
    <label><span>Effective date</span><input name="effectiveDate" type="date" defaultValue={(issue.eventTimestamp ?? issue.detectedAt).slice(0, 10)} required /></label>
    <label><span>Source name</span><input name="sourceName" placeholder="Finance reference or rate provider" required /></label>
    <label><span>Source URL</span><input name="sourceUrl" type="url" placeholder="https://…" required /></label>
  </div>;
}

function StaleRateInputs({ issue }: { issue: Issue }) {
  return <div className="issue-resolution-fields two-up">
    <label><span>Rate / product checked</span><input name="rateIdentifier" defaultValue={issue.provider} required /></label>
    <label><span>Verification date</span><input name="verificationDate" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label>
    <label><span>Official pricing URL</span><input name="sourceUrl" type="url" placeholder="https://provider.example/pricing" required /></label>
    <label><span>Verification result</span><select name="verificationResult" defaultValue="unchanged"><option value="unchanged">Stored price is unchanged</option><option value="new-version">Pricing changed — create a new version</option><option value="retire">Product retired — expire the active rate</option></select></label>
    <label className="full-width"><span>Verification note</span><textarea name="verificationNote" rows={3} minLength={10} placeholder="What was compared and any plan-specific context" required /></label>
  </div>;
}

function ManualInputs() {
  return <div className="issue-resolution-fields two-up">
    <label className="full-width"><span>Resolution summary</span><textarea name="resolutionSummary" rows={3} minLength={10} placeholder="What changed in the owning system or workflow?" required /></label>
    <label><span>Evidence or deployment URL</span><input name="evidenceUrl" type="url" placeholder="https://…" /></label>
    <label><span>Successful event / trace ID</span><input name="verificationReference" placeholder="Event, trace, test, or migration ID" required /></label>
  </div>;
}

export function CostLabIssueResolution({ issue }: { issue: Issue }) {
  const guide = getCostLabResolutionGuide(issue);
  const [brief, setBrief] = useState("");
  const [copyStatus, setCopyStatus] = useState("");

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBrief(buildCostLabResolutionBrief(issue, guide, formEntries(form)));
    setCopyStatus("Resolution brief ready for review.");
  }

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief);
      setCopyStatus("Copied. Attach the brief to the reviewed change or runbook.");
    } catch {
      setCopyStatus("Copy was blocked by the browser. Select the brief text manually.");
    }
  }

  if (issue.status === "resolved") {
    return <div className="issue-resolution-complete"><strong>Resolution recorded</strong><p>This historical issue is closed. Technical details remain available for audit.</p></div>;
  }

  return <details className="issue-resolution">
    <summary><span>Resolve this issue</span><small>{guide.title}</small></summary>
    <div className="issue-resolution-content">
      <div className="issue-resolution-heading"><div><span className="resolution-step-number">1</span><div><strong>Understand the path</strong><p>{guide.summary}</p></div></div>{guide.route && guide.routeLabel ? <Link href={guide.route} className="button secondary">{guide.routeLabel} →</Link> : null}</div>
      <ol className="issue-resolution-steps">{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <form onSubmit={prepare} className="issue-resolution-form">
        <div className="issue-resolution-heading"><div><span className="resolution-step-number">2</span><div><strong>Provide resolution details</strong><p>Required fields become part of a reviewable remediation brief.</p></div></div></div>
        {guide.kind === "missing-rate" ? <RateInputs issue={issue} /> : guide.kind === "exchange-rate" ? <ExchangeRateInputs issue={issue} /> : guide.kind === "stale-rate" ? <StaleRateInputs issue={issue} /> : <ManualInputs />}
        <button className="button primary" type="submit">Prepare resolution brief</button>
      </form>
      {brief ? <div className="issue-resolution-output">
        <div className="issue-resolution-heading"><div><span className="resolution-step-number">3</span><div><strong>Apply, verify, then close</strong><p>{guide.completionCheck}</p></div></div><button type="button" className="button secondary" onClick={copyBrief}>Copy brief</button></div>
        <pre tabIndex={0}>{brief}</pre>
        <p className="issue-safety-note"><strong>No automatic write:</strong> this screen does not change billing configuration or historical usage. Apply the brief through the reviewed migration or deployment workflow, verify the completion check, then record closure in the same change.</p>
      </div> : null}
      {copyStatus ? <p className="issue-resolution-status" role="status">{copyStatus}</p> : null}
    </div>
  </details>;
}
