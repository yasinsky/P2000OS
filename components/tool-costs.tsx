"use client";

import { useState } from "react";
import type { Subscription } from "../lib/types";
import { Badge } from "./ui";
import { CompanyLogo } from "./company-logo";

export function ToolCosts({ subscriptions }: { subscriptions: Subscription[] }) {
  const [includeDevelopment, setIncludeDevelopment] = useState(true);
  const included = subscriptions.filter((item) => includeDevelopment || item.classification !== "development expense");
  return <><div className="unit-toggle"><div><strong>Product unit economics</strong><span>Use the same inclusion control for summaries at any scale.</span></div><label className="switch-label"><input type="checkbox" checked={includeDevelopment} onChange={(event) => setIncludeDevelopment(event.target.checked)} /><span className="switch" />Include development expenses</label></div>{subscriptions.length ? <div className="subscription-grid">{subscriptions.map((tool) => <article className={`subscription-card${!includeDevelopment && tool.classification === "development expense" ? " excluded" : ""}`} key={tool.id}><CompanyLogo name={tool.provider ?? tool.name} logoUrl={tool.providerLogoUrl ?? null} /><div className="subscription-title"><h3>{tool.name}</h3><p>{tool.provider ?? "Provider not linked"}</p></div><Badge tone={tool.status === "active" ? "positive" : "neutral"}>{tool.status}</Badge><div className="subscription-cost"><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: tool.currency }).format(tool.monthlyCost)}</strong><span>/ month</span></div><dl><div><dt>Purpose</dt><dd>{tool.purpose}</dd></div><div><dt>Classification</dt><dd>{tool.classification}</dd></div><div><dt>Started</dt><dd>{tool.startDate}</dd></div><div><dt>Next renewal</dt><dd>{tool.renewalDate ?? "Not scheduled"}</dd></div><div><dt>Environment</dt><dd>{tool.environment}</dd></div></dl></article>)}</div> : <div className="empty-state"><strong>No subscriptions in this period</strong><p>Choose another reporting period or add a bill-backed subscription.</p></div>}<div className="included-total"><span>Included recurring cost</span><strong>${included.reduce((sum, item) => sum + item.monthlyCost, 0).toFixed(2)} / month</strong></div></>;
}
