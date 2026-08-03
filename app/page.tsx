import Link from "next/link";

const plannedModules = [
  {
    number: "04 / 06",
    title: "Pricing Intelligence",
    description: "Track market pricing, packaging, and positioning shifts.",
  },
  {
    number: "05 / 06",
    title: "Changelog Intelligence",
    description: "Turn product updates into a reliable stream of market signals.",
  },
  {
    number: "06 / 06",
    title: "Battlecards",
    description: "Equip teams with concise, current competitive guidance.",
  },
] as const;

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
          <p>03 available / 03 planned</p>
        </div>

        <div className="os-primary-grid">
          <Link
            className="os-module-card os-module-card--available"
            href="/competitive-intelligence"
            aria-label="Open Competitor Intelligence"
          >
            <div className="os-module-topline">
              <span className="os-module-id">01 / 06</span>
              <span className="os-status os-status--available">Available</span>
            </div>

            <div className="os-module-copy">
              <p className="os-module-kicker">Signals into action</p>
              <h3>Competitor Intelligence</h3>
              <p>
                Monitor competitors, identify meaningful changes, and turn
                public evidence into actionable product marketing briefs.
              </p>
            </div>

            <div className="os-capabilities" aria-label="Competitor Intelligence capabilities">
              <span>Evidence library</span>
              <span>Ranked insights</span>
              <span>Competitive briefs</span>
            </div>

            <div className="os-module-footer">
              <span className="os-open-module">Open module</span>
              <span className="os-arrow-button" aria-hidden="true">↗</span>
            </div>
          </Link>

          <Link
            className="os-module-card os-module-card--available"
            href="/ai-cost-center"
            aria-label="Open AI Cost Lab"
          >
            <div className="os-module-topline">
              <span className="os-module-id">02 / 06</span>
              <span className="os-status os-status--available">Available</span>
            </div>

            <div className="os-module-copy">
              <p className="os-module-kicker">Cost, quality, and control</p>
              <h3>AI Cost Lab</h3>
              <p>
                Track AI usage, compare providers and models, control budgets,
                and balance product quality against cost.
              </p>
            </div>

            <div
              className="os-capabilities"
              aria-label="AI Cost Lab capabilities"
            >
              <span>Usage ledger</span>
              <span>Model router</span>
              <span>Cost dashboard</span>
            </div>

            <div className="os-module-footer">
              <span className="os-open-module">Open module</span>
              <span className="os-arrow-button" aria-hidden="true">↗</span>
            </div>
          </Link>

          <Link
            className="os-module-card os-module-card--available os-module-card--email"
            href="/email-intake"
            aria-label="Open Email Intake"
          >
            <div className="os-module-topline">
              <span className="os-module-id">03 / 06</span>
              <span className="os-status os-status--available">Available</span>
            </div>

            <div className="os-module-copy">
              <p className="os-module-kicker">Source into evidence</p>
              <h3>Email Intake</h3>
              <p>
                Preserve forwarded emails, separate commentary from source
                language, review uncertain fields, and retrieve trusted evidence.
              </p>
            </div>

            <div className="os-capabilities" aria-label="Email Intake capabilities">
              <span>Source preservation</span>
              <span>Review queue</span>
              <span>Traceable search</span>
            </div>

            <div className="os-module-footer">
              <span className="os-open-module">Open module</span>
              <span className="os-arrow-button" aria-hidden="true">↗</span>
            </div>
          </Link>
        </div>
      </section>

      <section className="os-planned-section" aria-labelledby="os-planned-title">
        <div className="os-section-bar os-section-bar--planned">
          <h2 id="os-planned-title">Planned modules</h2>
          <p>Roadmap</p>
        </div>

        <div className="os-planned-grid">
          {plannedModules.map((module) => (
            <article className="os-planned-card" key={module.title}>
              <div className="os-planned-topline">
                <span className="os-module-id">{module.number}</span>
                <span className="os-status os-status--planned">Planned</span>
              </div>
              <div>
                <h3>{module.title}</h3>
                <p>{module.description}</p>
              </div>
              <span className="os-planned-mark" aria-hidden="true">↘</span>
            </article>
          ))}
        </div>
      </section>

      <footer className="os-footer">
        <span>PMM OS</span>
        <span>A growing system for product marketing work</span>
      </footer>
    </main>
  );
}
