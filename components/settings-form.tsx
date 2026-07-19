"use client";

import { useState } from "react";

export function SettingsForm() {
  const [saved, setSaved] = useState(false);
  return <form className="settings-form" onSubmit={(event) => { event.preventDefault(); setSaved(true); window.setTimeout(() => setSaved(false), 2500); }}>
    <section className="settings-section"><div><h2>Cost & currency</h2><p>Controls how totals and budget warnings appear.</p></div><div className="settings-fields"><label>Default display currency<select defaultValue="USD"><option>USD</option><option>SEK</option></select></label><label>USD → SEK exchange rate<input defaultValue="9.42" inputMode="decimal" /></label><label>Monthly budget<input defaultValue="100.00" inputMode="decimal" /><span className="input-prefix">$</span></label><label>Timezone<select defaultValue="Europe/Stockholm"><option>Europe/Stockholm</option><option>UTC</option></select></label></div></section>
    <section className="settings-section"><div><h2>Budget alerts</h2><p>Warnings appear in the app at these thresholds.</p></div><div className="threshold-row">{[50, 75, 90, 100].map((value) => <label key={value}><input type="checkbox" defaultChecked />{value}%</label>)}</div></section>
    <section className="settings-section"><div><h2>Data & privacy</h2><p>Prompt and response content remain off by default.</p></div><div className="toggle-list"><label><span><strong>Store raw provider metadata</strong><small>Useful for debugging usage responses.</small></span><input type="checkbox" defaultChecked /></label><label><span><strong>Store prompt content</strong><small>Not recommended for the MVP.</small></span><input type="checkbox" /></label><label><span><strong>Store response content</strong><small>Not recommended for the MVP.</small></span><input type="checkbox" /></label><label><span><strong>Retention period</strong><small>Delete usage metadata after this period.</small></span><select defaultValue="365 days"><option>90 days</option><option>365 days</option><option>Keep indefinitely</option></select></label></div></section>
    <div className="settings-actions">{saved ? <span className="save-confirmation">✓ Settings saved</span> : null}<button className="button primary" type="submit">Save settings</button></div>
  </form>;
}
