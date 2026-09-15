import type { Budget, ExchangeRate } from "../lib/types";
import type { AiQuotaScopeView } from "../lib/ai-routing/quota-advisor";
import { AiTaskQuotaSettings } from "./ai-quota-advisor";

export function SettingsForm({ budget, exchangeRate, quotas }: { budget: Budget | null; exchangeRate: ExchangeRate | null; quotas: AiQuotaScopeView[] | null }) {
  return <div className="settings-form">
    <section className="settings-section"><div><h2>Cost & currency</h2><p>Current values read from the Cost Lab database.</p></div><div className="settings-fields"><label>Primary stored currency<input value="USD" readOnly /></label><label>USD → SEK exchange rate<input value={exchangeRate ? String(exchangeRate.rate) : "Not configured"} readOnly /></label><label>Monthly budget<input value={budget ? `${budget.currency} ${budget.amount.toFixed(2)}` : "Not configured"} readOnly /></label><label>Exchange-rate source<input value={exchangeRate?.source ?? "Not configured"} readOnly /></label></div></section>
    <section className="settings-section"><div><h2>Budget alerts</h2><p>Thresholds attached to the active PMM OS budget.</p></div>{budget?.thresholds.length ? <div className="threshold-row">{budget.thresholds.map((value) => <span className="badge badge-neutral" key={value}>{value}%</span>)}</div> : <div className="empty-state"><strong>No active budget thresholds</strong><p>Create an active budget record before budget warnings are shown.</p></div>}</section>
    {quotas !== null ? <AiTaskQuotaSettings scopes={quotas} /> : null}
    <section className="settings-section"><div><h2>Data & privacy</h2><p>These values reflect the implemented ingestion contract.</p></div><div className="toggle-list"><div><span><strong>Raw provider usage metadata</strong><small>Stored for event-level diagnostics.</small></span><strong>Stored</strong></div><div><span><strong>Prompt content</strong><small>The ingestion API has no prompt-content field.</small></span><strong>Not stored</strong></div><div><span><strong>Response content</strong><small>The ingestion API has no response-content field.</small></span><strong>Not stored</strong></div><div><span><strong>Retention period</strong><small>No automated deletion policy is implemented.</small></span><strong>Not configured</strong></div></div></section>
  </div>;
}
