"use client";
export default function PersonaLensError({ reset }: { reset: () => void }) {
  return <div className="empty-state"><h1>Persona lens is temporarily unavailable</h1><p>The shared persona layer could not be loaded. Other Market dossier screens are unaffected.</p><button className="button secondary" onClick={reset}>Try again</button></div>;
}
