import "./styles.css";

const strengths = [
  "Strategy-first product marketing leadership",
  "AI-native workflow design and practical execution",
  "Structured research, messaging, and competitive clarity",
  "Cross-functional partner for product, GTM, and revenue teams",
];

const highlights = [
  {
    label: "Core signal",
    value: "Product marketer turned systems thinker",
    detail: "Able to move between strategic narrative and operational execution without losing precision.",
  },
  {
    label: "Best at",
    value: "Turning ambiguity into clarity",
    detail: "Research, synthesis, and framing that gives teams a useful next move instead of more noise.",
  },
  {
    label: "Working style",
    value: "High-trust, high-velocity collaborator",
    detail: "Strong on clear priorities, rapid iteration, and thoughtful communication across teams.",
  },
];

const cvTakeaways = [
  "Built and scaled product marketing systems across research, messaging, launch, and enablement contexts.",
  "Brings a strong blend of market understanding, operational rigor, and hands-on experimentation.",
  "Consistently translates technical complexity into crisp customer value and strategic action.",
  "Works effectively at the intersection of product narrative, competitive intelligence, and AI-enabled workflow design.",
];

const personalitySummary = `Analytical, curious, and unusually grounded. This person is not driven by hype; they are driven by patterns, leverage, and useful outcomes. They tend to be thoughtful, proactive, and quietly ambitious — someone who notices what others miss, structures chaos into decisions, and creates systems that make teams sharper. They are constructive, collaborative, and high-integrity, with a strong bias toward clarity and momentum.`;

export default function MeLandingPage() {
  return (
    <main className="me-page-shell">
      <section className="me-banner" aria-label="Career banner">
        <div className="me-banner-copy">
          <p className="me-kicker">PMM.ZONE / ME</p>
          <h1>“Build the system, then make the signal obvious.”</h1>
        </div>
        <div className="me-banner-badge">CV snapshot</div>
      </section>

      <section className="me-hero">
        <div>
          <p className="me-label">About</p>
          <h2>Product marketing operator with a strong systems lens.</h2>
        </div>
        <p className="me-intro">
          A cross-functional marketer who blends strategic thinking, research depth, and executional discipline.
          The profile is defined by the ability to turn market complexity into clear positioning, reliable customer
          insight, and practical operating systems that teams can actually use.
        </p>
      </section>

      <section className="me-grid" aria-label="Key takeaways">
        <article className="me-card me-card--primary">
          <p className="me-label">Key takeaways from the CV</p>
          <ul>
            {cvTakeaways.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </article>

        <article className="me-card">
          <p className="me-label">Strengths</p>
          <ul>
            {strengths.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </article>
      </section>

      <section className="me-highlights" aria-label="Highlights">
        {highlights.map((item) => (
          <article className="me-highlight" key={item.label}>
            <p>{item.label}</p>
            <strong>{item.value}</strong>
            <span>{item.detail}</span>
          </article>
        ))}
      </section>

      <section className="me-personality" aria-labelledby="personality-summary-title">
        <div className="me-personality-header">
          <p className="me-label">Personality summary</p>
          <h3 id="personality-summary-title">Based on recent conversations</h3>
        </div>
        <p>{personalitySummary}</p>
      </section>
    </main>
  );
}
