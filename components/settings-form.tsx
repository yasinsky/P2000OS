import type { Budget, ExchangeRate } from "../lib/types";
import type { AiQuotaScopeView } from "../lib/ai-routing/quota-advisor";
import { AiTaskQuotaSettings } from "./ai-quota-advisor";
import { CreditPlansControl } from "./rail/credit-plans-control";
import { MonthlyCapControl } from "./rail/monthly-cap-control";
import { Card, Pill } from "./rail/primitives";
import { SettingsRetry } from "./settings-retry";

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="mt-1 rounded-md border border-line bg-subtle px-3 py-2 text-sm text-ink">{value}</dd>
    </div>
  );
}

export function SettingsForm({ budget, exchangeRate, quotas }: { budget: Budget | null; exchangeRate: ExchangeRate | null; quotas: AiQuotaScopeView[] | null }) {
  return (
    <>
      <Card title="Monthly spend cap"><MonthlyCapControl /></Card>
      <Card title="Credit plans"><CreditPlansControl /></Card>
      <Card title="Cost & currency">
        <p className="mb-4 text-sm text-ink-muted">Current values read from the Cost Lab database.</p>
        <dl className="grid gap-4 sm:grid-cols-2">
          <ReadOnlyField label="Primary stored currency" value="USD" />
          <ReadOnlyField label="USD → SEK exchange rate" value={exchangeRate ? String(exchangeRate.rate) : "Not configured"} />
          <ReadOnlyField label="Monthly budget" value={budget ? `${budget.currency} ${budget.amount.toFixed(2)}` : "Not configured"} />
          <ReadOnlyField label="Exchange-rate source" value={exchangeRate?.source ?? "Not configured"} />
        </dl>
      </Card>
      <Card title="Budget alerts">
        {budget?.thresholds.length ? (
          <div className="flex flex-wrap gap-2">{budget.thresholds.map((value) => <Pill key={value}>{value}%</Pill>)}</div>
        ) : (
          <p className="text-sm text-ink-muted">No budget alerts are active. Set a monthly spend cap above to turn them on.</p>
        )}
      </Card>
      {quotas !== null ? <AiTaskQuotaSettings scopes={quotas} /> : <Card title="AI task quotas"><p role="status" className="text-sm text-warning">Quota settings are unavailable. Existing limits have not been removed or reset.</p><SettingsRetry /></Card>}
      <Card title="Data & privacy">
        <p className="mb-4 text-sm text-ink-muted">These values reflect the implemented ingestion contract.</p>
        <dl className="divide-y divide-line text-sm">
          {[
            ["Raw provider usage metadata", "Stored for event-level diagnostics.", "Stored"],
            ["Prompt content", "The ingestion API has no prompt-content field.", "Not stored"],
            ["Response content", "The ingestion API has no response-content field.", "Not stored"],
            ["Retention period", "No automated deletion policy is implemented.", "Not configured"],
          ].map(([name, note, state]) => (
            <div key={name} className="flex items-center justify-between gap-4 py-3">
              <div><dt className="font-medium text-ink">{name}</dt><dd className="text-xs text-ink-muted">{note}</dd></div>
              <span className="shrink-0 font-medium text-ink">{state}</span>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}
