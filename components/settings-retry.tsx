"use client";

import { useState } from "react";

export function SettingsRetry({ label = "Retry settings" }: { label?: string }) {
  const [pending, setPending] = useState(false);
  return <div className="mt-3"><button type="button" className="button secondary" disabled={pending} onClick={() => { setPending(true); window.location.reload(); }}>{pending ? "Reloading…" : label}</button></div>;
}
