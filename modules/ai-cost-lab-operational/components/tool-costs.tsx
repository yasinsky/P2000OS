"use client";

import { useState } from "react";
import { subscriptions } from "../lib/seed-data";
import { Badge } from "./ui";

export function ToolCosts() {
  const [includeDevelopment, setIncludeDevelopment] = useState(true);
  const included = subscriptions.filter((item) => includeDevelopment || item.classification !== "development expense");
  return <><div className="unit-toggle"><div><strong>Product unit economics</strong><span>Choose whether development tools affect product-level totals.</span></div><label className="switch-label"><input type="checkbox" checked={includeDevelopment} onChange={(event) => setIncludeDevelopment(event.target.checked)} /><span className="switch" />Include development expenses</label></div><div className="subscription-grid">{subscriptions.map((tool) => <article className={`subscription-card${!includeDevelopment && tool.classification === "development expense" ? " excluded" : ""}`} key={tool.name}><div className="subscription-logo">{tool.name.slice(0, 1)}</div><div className="subscription-title"><h3>{tool.name}</h3><p>{tool.provider}</p></div><Badge tone={tool.status === "active" ? "positive" : "neutral"}>{tool.status}</Badge><div className="subscription-cost"><strong>${tool.monthlyCost}</strong><span>/ month</span></div><dl><div><dt>Purpose</dt><dd>{tool.purpose}</dd></div><div><dt>Classification</dt><dd>{tool.classification}</dd></div><div><dt>Next renewal</dt><dd>{tool.renewalDate}</dd></div><div><dt>Environment</dt><dd>{tool.environment}</dd></div></dl></article>)}</div><div className="included-total"><span>Included recurring cost</span><strong>${included.reduce((sum, item) => sum + item.monthlyCost, 0).toFixed(2)} / month</strong></div></>;
}
