"use client";
export default function CustomerJourneyError({ reset }: { reset: () => void }) {
  return <div className="empty-state"><h1>Customer Journey is temporarily unavailable</h1><p>The persona layer could not be loaded. No changes have been made.</p><button className="button secondary" onClick={reset}>Try again</button></div>;
}
