"use client";
export default function PersonaError({ reset }: { reset: () => void }) {
  return <div className="empty-state"><h1>Personas is temporarily unavailable</h1><p>The persona library could not be loaded. No changes have been made.</p><button className="button secondary" onClick={reset}>Try again</button></div>;
}
