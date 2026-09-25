import Link from "next/link";

export default function Home() {
  return (
    <main className="os-shell">
      <header className="os-masthead">
        <Link className="os-brand" href="/" aria-label="PMM OS home">
          <span className="os-brand-mark" aria-hidden="true" />
          <span>PMM OS</span>
        </Link>
        <p className="os-workspace-status">
          <span aria-hidden="true" />
          Workspace online
        </p>
      </header>

      <section className="os-hero" aria-labelledby="os-page-title">
        <div>
          <p className="os-eyebrow">Product Marketing / Workspace</p>
          <h1 id="os-page-title">Your product marketing operating system</h1>
        </div>
        <p className="os-hero-intro">
          Focused intelligence and decision tools for understanding markets,
          sharpening strategy, and operating AI-powered products with confidence.
        </p>
      </section>

      <section className="os-module-section" aria-labelledby="os-modules-title">
        <div className="os-section-bar">
          <h2 id="os-modules-title">Modules</h2>
          <p>03 available · Customer Journey starts with the persona layer</p>
        </div>

        <div className="os-primary-grid">
          <Link
            className="os-module-card os-module-card--available"
            href="/competitive-intelligence"
            aria-label="Open Market Signals"
          >
            <div className="os-module-topline">
              <span className="os-module-id">01 / 03</span>
              <span className="os-status os-status--available">Available</span>
            </div>

            <div className="os-module-copy">
              <p className="os-module-kicker">Signals into action</p>
              <h3>Market Signals</h3>
              <p>
                Monitor competitors, identify meaningful changes, and turn
                public evidence and preserved emails into actionable marketing briefs.
              </p>
            </div>

            <div className="os-capabilities" aria-label="Market Signals capabilities">
              <span>Email Intake</span>
              <span>Evidence library</span>
              <span>Ranked insights</span>
              <span>Competitive briefs</span>
            </div>

            <div className="os-module-footer">
              <span className="os-open-module">Open module</span>
              <span className="os-arrow-button" aria-hidden="true">↗</span>
            </div>
          </Link>

          <Link className="os-module-card os-module-card--available" href="/personas" aria-label="Open Personas">
            <div className="os-module-topline"><span className="os-module-id">02 / 03</span><span className="os-status os-status--available">Available</span></div>
            <div className="os-module-copy"><p className="os-module-kicker">Evidence into understanding</p><h3>Personas</h3><p>Build a living picture of your buyers. Gather evidence, review new facts, and share what you know across your marketing work.</p></div>
            <div className="os-capabilities"><span>Buyer profiles</span><span>Source library</span><span>Reviewed updates</span><span>Shared knowledge</span></div>
            <div className="os-module-footer"><span className="os-open-module">Open module</span><span className="os-arrow-button" aria-hidden="true">↗</span></div>
          </Link>
          <Link className="os-module-card os-module-card--available" href="/customer-journey" aria-label="Open Customer Journey persona layer">
            <div className="os-module-topline"><span className="os-module-id">03 / 03</span><span className="os-status os-status--available">Persona layer</span></div>
            <div className="os-module-copy"><p className="os-module-kicker">People across the journey</p><h3>Customer Journey</h3><p>See who shapes each buying stage, connect buyer needs to the journey, and reveal gaps in your understanding.</p></div>
            <div className="os-capabilities"><span>Buying committee</span><span>Stage contributions</span><span>Knowledge gaps</span></div>
            <div className="os-module-footer"><span className="os-open-module">Explore persona layer</span><span className="os-arrow-button" aria-hidden="true">↗</span></div>
          </Link>
        </div>
      </section>

      <footer className="os-footer">
        <span>PMM OS</span>
        <span>A growing system for product marketing work</span>
      </footer>
    </main>
  );
}
