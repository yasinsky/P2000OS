"use client";

import { useState } from "react";
import { CI_RELEVANCE_LEVELS, type CiRelevance } from "../../lib/competitive-intelligence/feature-relevance";

const LABELS: Record<CiRelevance, string> = { direct: "Direct", background: "Background", noise: "Noise" };

export function FeatureRelevanceSelect({ itemId, relevance, source }: { itemId: string; relevance: string | null; source: string | null }) {
  const [value, setValue] = useState(relevance ?? "");
  const [origin, setOrigin] = useState(source);
  const [error, setError] = useState(false);

  async function change(next: string) {
    const previous = value;
    setValue(next); setError(false);
    const response = await fetch(`/api/v1/competitive-intelligence/knowledge/${itemId}/relevance`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ relevance: next }) }).catch(() => null);
    if (response?.ok) setOrigin("user");
    else { setValue(previous); setError(true); }
  }

  return (
    <label>
      Relevance{origin === "ai" ? " · AI suggestion" : ""}{" "}
      <select value={value} onChange={(event) => void change(event.target.value)}>
        {value ? null : <option value="">Not set</option>}
        {CI_RELEVANCE_LEVELS.map((level) => <option key={level} value={level}>{LABELS[level]}</option>)}
      </select>
      {error ? <span role="alert"> Not saved</span> : null}
    </label>
  );
}
