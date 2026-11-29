"use client";

import { useState } from "react";
import { Button, Card, Pill } from "./rail/primitives";
import type {
  AiActionCostAdvice,
  AiQuotaDecision,
  AiQuotaScopeView,
} from "../lib/ai-routing/quota-advisor";

function money(value: number) {
  return `$${value < 0.01 ? value.toFixed(3) : value.toFixed(2)}`;
}

function scopeName(scope: AiQuotaScopeView) {
  return scope.scopeId
    .replace(/^[^:]+:/, "")
    .replaceAll("_", " ")
    .replaceAll("-", " ");
}

async function patchDecision(
  scope: AiQuotaScopeView,
  decision: AiQuotaDecision,
  customAmountUsd?: number,
) {
  const response = await fetch(
    `/api/internal/ai-quotas/${encodeURIComponent(scope.scopeId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scopeType: scope.scopeType,
        decision,
        ...(decision === "custom" ? { customAmountUsd } : {}),
      }),
    },
  );
  const result = await response.json() as { scope?: AiQuotaScopeView; error?: string };
  if (!response.ok || !result.scope) {
    throw new Error(result.error ?? "The quota decision could not be saved.");
  }
  return result.scope;
}

export function NoAiCostHint({ children = "No AI cost" }: { children?: string }) {
  return <span className="ai-cost-hint ai-cost-hint--free">{children}</span>;
}

export function AiActionCostHint({ advice, detail }: { advice: AiActionCostAdvice | null; detail?: string }) {
  return advice ? <AvailableAiActionCostHint advice={advice} detail={detail} /> : null;
}

function AvailableAiActionCostHint({
  advice,
  detail,
}: {
  advice: AiActionCostAdvice;
  detail?: string;
}) {
  const [scope, setScope] = useState(advice.quota);
  const [customizing, setCustomizing] = useState(false);
  const [customAmount, setCustomAmount] = useState(
    String(scope.suggestedUsd ?? scope.quotaUsd ?? ""),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: AiQuotaDecision) {
    const value = Number(customAmount);
    if (decision === "custom" && (!Number.isFinite(value) || value <= 0)) {
      setError("Enter a positive USD amount.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      setScope(await patchDecision(
        scope,
        decision,
        decision === "custom" ? value : undefined,
      ));
      setCustomizing(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The quota decision could not be saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="ai-action-advice">
      <span className="ai-cost-hint">
        {advice.estimate.basis === "historical" && advice.estimate.estimateUsd != null
          ? `Est. ${money(advice.estimate.estimateUsd)} · ${advice.estimate.sampleSize} recent task${advice.estimate.sampleSize === 1 ? "" : "s"}`
          : `Up to ${money(advice.ceilingUsd)} · no history yet`}
        {detail ? ` · ${detail}` : ""}
      </span>
      {scope.suggestionAvailable && scope.suggestedUsd != null ? (
        <aside className="ai-quota-suggestion" aria-label="AI quota suggestion">
          <p>
            Based on your last {scope.recentPricedSampleSize} tasks
            {scope.averageCostUsd != null ? ` (avg ${money(scope.averageCostUsd)}` : ""}
            {scope.p90CostUsd != null ? `, up to ${money(scope.p90CostUsd)})` : scope.averageCostUsd != null ? ")" : ""},
            {" "}we suggest a {scope.windowHours}h quota of {money(scope.suggestedUsd)} for {scopeName(scope)}.
          </p>
          {customizing ? (
            <div className="ai-quota-customize">
              <label>
                <span>USD / {scope.windowHours}h</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={customAmount}
                  onChange={(event) => setCustomAmount(event.target.value)}
                />
              </label>
              <button className="button primary" type="button" disabled={pending} onClick={() => void decide("custom")}>Save</button>
              <button className="button quiet" type="button" disabled={pending} onClick={() => setCustomizing(false)}>Cancel</button>
            </div>
          ) : (
            <div className="ai-quota-actions">
              <button className="button primary" type="button" disabled={pending} onClick={() => void decide("accept")}>Accept</button>
              <button className="button secondary" type="button" disabled={pending} onClick={() => setCustomizing(true)}>Customize</button>
              <button className="button quiet" type="button" disabled={pending} onClick={() => void decide("dismiss")}>Not now</button>
            </div>
          )}
          {error ? <span className="ai-quota-error" role="status">{error}</span> : null}
        </aside>
      ) : null}
    </div>
  );
}

function stateLabel(scope: AiQuotaScopeView) {
  if (scope.calibrationState === "calibrating") {
    return scope.sampleSize < 4
      ? `Calibrating · ${scope.sampleSize}/4 samples`
      : `Calibrating · ${scope.recentPricedSampleSize}/4 recent priced · ${scope.sampleSize} total`;
  }
  if (scope.calibrationState === "suggested" && !scope.suggestionAvailable) {
    return "Suggested · snoozed";
  }
  return scope.calibrationState[0].toUpperCase() + scope.calibrationState.slice(1);
}

function QuotaSettingsRow({ initialScope }: { initialScope: AiQuotaScopeView }) {
  const [scope, setScope] = useState(initialScope);
  const [customAmount, setCustomAmount] = useState(
    String(scope.quotaUsd ?? scope.suggestedUsd ?? ""),
  );
  const [customizing, setCustomizing] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function decide(decision: AiQuotaDecision) {
    const value = Number(customAmount);
    if (decision === "custom" && (!Number.isFinite(value) || value <= 0)) {
      setMessage("Enter a positive USD amount.");
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const updated = await patchDecision(
        scope,
        decision,
        decision === "custom" ? value : undefined,
      );
      setScope(updated);
      setCustomAmount(String(updated.quotaUsd ?? updated.suggestedUsd ?? ""));
      setCustomizing(false);
      setMessage(decision === "dismiss" ? "Suggestion snoozed." : "Quota saved.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "The quota could not be saved.");
    } finally {
      setPending(false);
    }
  }

  const editable = scope.calibrationState === "accepted" || scope.calibrationState === "custom";
  return (
    <div className="py-4">
      {/* One shared column template for every row (name | state | amount | actions) so the columns line up
          down the list; stacked below 1024px. */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_12rem_9.5rem_20rem] lg:items-center lg:gap-x-4">
        <div className="min-w-0">
          <p className="text-sm font-medium capitalize text-ink">{scopeName(scope)}</p>
          <p className="text-xs text-ink-muted">{scope.scopeType.replace("_", " ")} · {scope.scopeId}</p>
        </div>
        <div className="lg:justify-self-start"><Pill tone={scope.calibrationState === "calibrating" ? "neutral" : "info"}>{stateLabel(scope)}</Pill></div>
        <div className="lg:text-right">
          <p className="text-xs text-ink-muted">{scope.quotaUsd != null ? "Current quota" : scope.suggestedUsd != null ? "Suggested quota" : "Quota"}</p>
          <p className="text-sm font-medium text-ink">
            {scope.quotaUsd != null
              ? `${money(scope.quotaUsd)} per ${scope.windowHours}h`
              : scope.suggestedUsd != null
                ? `${money(scope.suggestedUsd)} per ${scope.windowHours}h`
                : "Waiting for history"}
          </p>
          {scope.quotaUsd != null && scope.suggestedUsd != null && scope.suggestedUsd !== scope.quotaUsd ? (
            <p className="text-xs text-ink-muted">Suggested {money(scope.suggestedUsd)}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 lg:flex-nowrap lg:justify-end">
          {scope.suggestionAvailable ? (
            <>
              <Button disabled={pending} onClick={() => void decide("accept")}>Accept</Button>
              <Button variant="outlined" disabled={pending} onClick={() => setCustomizing(true)}>Customize</Button>
              <Button variant="text" disabled={pending} onClick={() => void decide("dismiss")}>Not now</Button>
            </>
          ) : editable ? (
            <Button variant="outlined" disabled={pending} onClick={() => setCustomizing(true)}>Edit quota</Button>
          ) : null}
        </div>
      </div>
      {customizing ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-ink-muted">USD / {scope.windowHours}h
            <input className="mt-1 block h-9 w-32 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink" type="number" min="0.01" step="0.01" value={customAmount} onChange={(event) => setCustomAmount(event.target.value)} />
          </label>
          <Button disabled={pending} onClick={() => void decide("custom")}>Save</Button>
          <Button variant="text" disabled={pending} onClick={() => setCustomizing(false)}>Cancel</Button>
        </div>
      ) : null}
      {message ? <p className="mt-2 text-xs text-ink-muted" role="status">{message}</p> : null}
    </div>
  );
}

export function AiTaskQuotaSettings({ scopes }: { scopes: AiQuotaScopeView[] }) {
  return (
    <Card title="AI task quotas">
      <p className="text-sm text-ink-muted">Calibrated 24-hour controls for frameworks and task kinds. Global monthly budget settings are unchanged.</p>
      {scopes.length ? (
        <div className="mt-2 divide-y divide-line">
          {scopes.map((scope) => (
            <QuotaSettingsRow
              key={`${scope.scopeType}:${scope.scopeId}`}
              initialScope={scope}
            />
          ))}
        </div>
      ) : (
        <div className="mt-4 rounded-lg bg-subtle px-4 py-3">
          <p className="text-sm font-medium text-ink">No AI task history yet</p>
          <p className="text-sm text-ink-muted">Scopes appear here after their first routed task. The existing hard safety ceilings still apply.</p>
        </div>
      )}
    </Card>
  );
}
