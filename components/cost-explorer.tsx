"use client";

import { useState } from "react";
import { BreakdownBars } from "./charts";

type WorkflowCosts = Array<{
  id: string;
  label: string;
  detail?: string;
  components: Array<{ label: string; value: number }>;
}>;

export function CostExplorer({ workflows }: { workflows: WorkflowCosts }) {
  const [workflow, setWorkflow] = useState(workflows[0]?.id ?? "");
  const selected = workflows.find((item) => item.id === workflow) ?? workflows[0];
  const components = selected?.components ?? [];
  const total = components.reduce((sum, item) => sum + item.value, 0);
  if (!workflows.length) {
    return <div className="empty-state"><strong>No connected workflow costs</strong><p>Successful usage events with resolved rates will appear here.</p></div>;
  }
  return <div className="cost-explorer"><div className="workflow-select"><label>Workflow<select value={selected.id} onChange={(event) => setWorkflow(event.target.value)}>{workflows.map((item) => <option key={item.id} value={item.id}>{item.label}{item.detail ? ` — ${item.detail}` : ""}</option>)}</select></label><div><span>Average cost per successful run</span><strong>${total.toFixed(3)}</strong></div></div><BreakdownBars data={components} /><div className="composition-total"><span>Average estimated cost</span><strong>${total.toFixed(3)}</strong><small>Calculated from {components.length} recorded billable tasks</small></div></div>;
}
