"use client";

import { useState } from "react";
import { Select } from "./interactive";
import { RegulatorHighlights } from "./regulator-highlights";

// The Regulator highlights chat for the Regulators view: one regulator at a time, the same grounded
// chat as on the regulator's own page. Switching regulator starts a fresh conversation.
export function RegulatorsChat({ regulators, initialId }: { regulators: { id: string; name: string }[]; initialId?: string }) {
  const [id, setId] = useState(regulators.some((regulator) => regulator.id === initialId) ? initialId! : regulators[0]?.id ?? "");
  const current = regulators.find((regulator) => regulator.id === id);
  if (!current) return null;
  return (
    <div className="space-y-3">
      {regulators.length > 1 ? (
        <Select label="Ask about" value={id} onChange={setId} options={regulators.map((regulator) => ({ value: regulator.id, label: regulator.name }))} />
      ) : null}
      <RegulatorHighlights key={current.id} companyId={current.id} regulatorName={current.name} />
    </div>
  );
}
