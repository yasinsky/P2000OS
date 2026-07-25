"use client";

import { useMemo, useState } from "react";

type View =
  | "catalog"
  | "overview"
  | "ledger"
  | "intelligence"
  | "rates"
  | "health"
  | "ingestion";

type CostStatus = "Confirmed" | "Provider reported" | "Estimated" | "Unresolved";

type LedgerEvent = {
  id: string;
  time: string;
  module: string;
  workflow: string;
  task: string;
  provider: string;
  model: string;
  tokens: string;
  success: boolean | null;
  cost: string;
  status: CostStatus;
  rate: string;
  calculation: string;
  latency: string;
};

const ledgerEvents: LedgerEvent[] = [
  {
    id: "evt_01K0W8FE9Q",
    time: "10:42:18",
    module: "Positioning Lab",
    workflow: "Message testing",
    task: "Synthesize evidence",
    provider: "Anthropic",
    model: "Claude 3.7 Sonnet",
    tokens: "74.2k",
    success: true,
    cost: "$1.2842",
    status: "Confirmed",
    rate: "anthropic-claude-3-7-2026-07",
    calculation: "(62,480 × $3.00 + 11,720 × $15.00) / 1M + $0.9210 tools",
    latency: "18.4s",
  },
  {
    id: "evt_01K0W8C4AV",
    time: "10:39:51",
    module: "Launch OS",
    workflow: "Asset review",
    task: "Image classification",
    provider: "Google",
    model: "Gemini 2.5 Flash",
    tokens: "18.9k",
    success: true,
    cost: "$0.0318",
    status: "Provider reported",
    rate: "google-gemini-2-5-flash-2026-06",
    calculation: "Provider usage line item · invoice reconciliation pending",
    latency: "4.1s",
  },
  {
    id: "evt_01K0W893N2",
    time: "10:35:06",
    module: "Research Hub",
    workflow: "Interview analysis",
    task: "Extract themes",
    provider: "OpenAI",
    model: "GPT-5 mini",
    tokens: "42.1k",
    success: true,
    cost: "$0.0196",
    status: "Confirmed",
    rate: "openai-gpt-5-mini-2026-07",
    calculation: "(36,040 × $0.25 + 6,080 × $2.00) / 1M",
    latency: "8.7s",
  },
  {
    id: "evt_01K0W83P7M",
    time: "10:28:44",
    module: "Competitive Intel",
    workflow: "Daily scan",
    task: "Search enrichment",
    provider: "Perplexity",
    model: "Sonar Pro",
    tokens: "—",
    success: true,
    cost: "$0.0460",
    status: "Estimated",
    rate: "perplexity-sonar-pro-2026-05",
    calculation: "1 request × $0.006 + 4 searches × $0.010",
    latency: "11.2s",
  },
  {
    id: "evt_01K0W7ZTTK",
    time: "10:22:13",
    module: "Narrative Builder",
    workflow: "First draft",
    task: "Generate narrative",
    provider: "OpenAI",
    model: "GPT-5",
    tokens: "126.4k",
    success: false,
    cost: "$1.8734",
    status: "Confirmed",
    rate: "openai-gpt-5-2026-07",
    calculation: "(104,800 × $1.25 + 21,600 × $8.00) / 1M + $1.5696 tools",
    latency: "42.6s",
  },
  {
    id: "evt_01K0W7W11C",
    time: "10:17:09",
    module: "Pricing Lab",
    workflow: "WTP simulator",
    task: "Scenario reasoning",
    provider: "Azure OpenAI",
    model: "o4-mini",
    tokens: "38.7k",
    success: null,
    cost: "—",
    status: "Unresolved",
    rate: "No matching rate",
    calculation: "Missing deployment-to-model mapping: sweden-prod-07",
    latency: "15.9s",
  },
  {
    id: "evt_01K0W7S9EX",
    time: "10:11:32",
    module: "Research Hub",
    workflow: "Source digest",
    task: "Summarize documents",
    provider: "Anthropic",
    model: "Claude 3.5 Haiku",
    tokens: "21.3k",
    success: true,
    cost: "$0.0271",
    status: "Provider reported",
    rate: "anthropic-haiku-2026-04",
    calculation: "Provider usage line item · $0.80 / $4.00 per 1M",
    latency: "3.8s",
  },
];

const dailySpend = [
  { day: "Jul 19", confirmed: 760, reported: 104, estimated: 55 },
  { day: "Jul 20", confirmed: 910, reported: 125, estimated: 64 },
  { day: "Jul 21", confirmed: 640, reported: 92, estimated: 38 },
  { day: "Jul 22", confirmed: 1180, reported: 142, estimated: 72 },
  { day: "Jul 23", confirmed: 995, reported: 113, estimated: 61 },
  { day: "Jul 24", confirmed: 1290, reported: 174, estimated: 96 },
  { day: "Today", confirmed: 890, reported: 129, estimated: 80 },
];

const navItems: { id: View; label: string; icon: string; badge?: string }[] = [
  { id: "catalog", label: "All PMM OS modules", icon: "▦" },
  { id: "overview", label: "Overview", icon: "⌂" },
  { id: "ledger", label: "Usage ledger", icon: "≡" },
  { id: "intelligence", label: "Cost intelligence", icon: "⌁" },
  { id: "rates", label: "Rates & fixed costs", icon: "◇" },
  { id: "health", label: "Health & issues", icon: "!" , badge: "7" },
  { id: "ingestion", label: "Ingestion", icon: "↳" },
];

const viewTitles: Record<View, { eyebrow: string; title: string; description: string }> = {
  catalog: {
    eyebrow: "P2000OS / MODULE LIBRARY",
    title: "PMM OS modules",
    description: "Every discovered implementation, preserved and available from one place.",
  },
  overview: {
    eyebrow: "AI COST LAB",
    title: "Cost & operations",
    description: "A traceable view of AI economics across every PMM OS experience.",
  },
  ledger: {
    eyebrow: "AI COST LAB / USAGE",
    title: "Usage ledger",
    description: "Every AI event, its calculation, and the evidence behind the total.",
  },
  intelligence: {
    eyebrow: "AI COST LAB / ANALYSIS",
    title: "Cost intelligence",
    description: "Find the providers, models, workflows, and tasks driving spend.",
  },
  rates: {
    eyebrow: "AI COST LAB / INVENTORY",
    title: "Rates & fixed costs",
    description: "Effective-dated pricing, subscriptions, tools, and historical versions.",
  },
  health: {
    eyebrow: "AI COST LAB / OPERATIONS",
    title: "Health & issues",
    description: "Know what is stale, missing, failing, or unresolved before totals drift.",
  },
  ingestion: {
    eyebrow: "AI COST LAB / PLATFORM",
    title: "Usage ingestion",
    description: "One authenticated contract for AI usage across current and future modules.",
  },
};

function StatusBadge({ status }: { status: CostStatus }) {
  return <span className={`status status-${status.toLowerCase().replace(" ", "-")}`}>{status}</span>;
}

function MetricDelta({ children, tone = "positive" }: { children: React.ReactNode; tone?: "positive" | "negative" | "neutral" }) {
  return <span className={`metric-delta ${tone}`}>{children}</span>;
}

export function AICostLab() {
  const [view, setView] = useState<View>("catalog");
  const [range, setRange] = useState("This month");
  const [currency, setCurrency] = useState<"USD" | "SEK">("USD");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All statuses");
  const [selectedEvent, setSelectedEvent] = useState<LedgerEvent | null>(null);
  const [toast, setToast] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const filteredEvents = useMemo(() => {
    const query = search.trim().toLowerCase();
    return ledgerEvents.filter((event) => {
      const matchesSearch =
        !query ||
        Object.values(event).some((value) => String(value).toLowerCase().includes(query));
      const matchesStatus = statusFilter === "All statuses" || event.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [search, statusFilter]);

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  function navigate(nextView: View) {
    setView(nextView);
    setSidebarOpen(false);
    setSelectedEvent(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const heading = viewTitles[view];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">P2</div>
          <div>
            <strong>PMM OS</strong>
            <span>Product marketing system</span>
          </div>
        </div>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="module-nav" aria-label="AI Cost Lab navigation">
          <button className="back-link" onClick={() => navigate("catalog")}>
            <span>←</span> All modules
          </button>
          <div className="module-title">
            <span className="module-icon">{view === "catalog" ? "▦" : "A¢"}</span>
            <div>
              <b>{view === "catalog" ? "Module Library" : "AI Cost Lab"}</b>
              <small>{view === "catalog" ? "All recovered versions" : "Economics & health"}</small>
            </div>
          </div>
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${view === item.id ? "active" : ""}`}
              onClick={() => navigate(item.id)}
              aria-current={view === item.id ? "page" : undefined}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.label}</span>
              {item.badge && <em>{item.badge}</em>}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <button onClick={() => showToast("Settings opened")}>
            <span>⚙</span> Module settings
          </button>
          <div className="user">
            <span>DN</span>
            <div>
              <b>Dimmi Nord</b>
              <small>Workspace admin</small>
            </div>
            <i>•••</i>
          </div>
        </div>
      </aside>

      {sidebarOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={() => setSidebarOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Open menu" onClick={() => setSidebarOpen(true)}>☰</button>
          <div className="breadcrumbs">
            <span>PMM OS</span>
            <b>/</b>
            <strong>{view === "catalog" ? "Module library" : "AI Cost Lab"}</strong>
          </div>
          <div className="top-actions">
            <span className="live-status"><i /> Data current · 2m ago</span>
            <button className="icon-button" aria-label="Search" onClick={() => view === "ledger" ? document.querySelector<HTMLInputElement>("#ledger-search")?.focus() : navigate("ledger")}>⌕</button>
            <button className="icon-button alert-button" aria-label="Notifications" onClick={() => navigate("health")}>♢<em>3</em></button>
            <button className="avatar" aria-label="Account">DN</button>
          </div>
        </header>

        <section className="content">
          <div className="page-heading">
            <div>
              <p className="eyebrow">{heading.eyebrow}</p>
              <h1>{heading.title}</h1>
              <p>{heading.description}</p>
            </div>
            {view !== "catalog" && <div className="heading-actions">
              <div className="currency-toggle" aria-label="Currency">
                <button className={currency === "USD" ? "selected" : ""} onClick={() => setCurrency("USD")}>USD</button>
                <button className={currency === "SEK" ? "selected" : ""} onClick={() => setCurrency("SEK")}>SEK</button>
              </div>
              <select value={range} onChange={(event) => setRange(event.target.value)} aria-label="Date range">
                <option>This month</option>
                <option>Last 30 days</option>
                <option>This quarter</option>
                <option>Custom range</option>
              </select>
              <button className="secondary-button" onClick={() => showToast("Export is being prepared")}>↓ Export</button>
            </div>}
          </div>

          {view === "catalog" && <ModuleCatalog navigate={navigate} />}
          {view === "overview" && <Overview currency={currency} navigate={navigate} />}
          {view === "ledger" && (
            <Ledger
              events={filteredEvents}
              search={search}
              setSearch={setSearch}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              setSelectedEvent={setSelectedEvent}
            />
          )}
          {view === "intelligence" && <Intelligence />}
          {view === "rates" && <Rates showToast={showToast} />}
          {view === "health" && <Health navigate={navigate} />}
          {view === "ingestion" && <Ingestion showToast={showToast} />}
        </section>
      </main>

      {selectedEvent && <EventDrawer event={selectedEvent} onClose={() => setSelectedEvent(null)} />}
      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </div>
  );
}

function ModuleCatalog({ navigate }: { navigate: (view: View) => void }) {
  return (
    <div className="view-stack">
      <section className="catalog-summary">
        <div>
          <span className="catalog-kicker">CONSOLIDATED WORKSPACE</span>
          <h2>Two distinct cost modules, no versions lost</h2>
          <p>
            Both implementations remain independent and Git-friendly. The platform
            edition is integrated here; the operational MVP runs alongside it on
            its own local port.
          </p>
        </div>
        <div className="catalog-count"><b>2</b><span>preserved versions</span></div>
      </section>

      <section className="module-card-grid">
        <article className="module-card featured">
          <div className="module-card-top">
            <span className="module-card-mark">A¢</span>
            <span className="module-version">PLATFORM EDITION</span>
          </div>
          <h2>AI Cost Lab</h2>
          <p>
            The newer PMM OS dashboard with multi-currency overview, usage ledger,
            cost intelligence, routing, rates, health diagnostics, and authenticated
            ingestion.
          </p>
          <div className="module-tags">
            <span>Current UI</span><span>D1 schema</span><span>Sites-ready</span>
          </div>
          <dl>
            <div><dt>Entry point</dt><dd>This PMM OS shell</dd></div>
            <div><dt>Source status</dt><dd><i /> Preserved</dd></div>
          </dl>
          <button className="module-open primary" onClick={() => navigate("overview")}>
            Open platform edition <span>→</span>
          </button>
        </article>

        <article className="module-card">
          <div className="module-card-top">
            <span className="module-card-mark legacy">AI</span>
            <span className="module-version legacy">OPERATIONAL MVP</span>
          </div>
          <h2>AI Cost Lab · Operational</h2>
          <p>
            The earlier multi-page implementation with detailed usage records,
            provider and rate administration, subscriptions, issues, settings,
            calculation services, tests, and a PMM OS client library.
          </p>
          <div className="module-tags">
            <span>Multi-page</span><span>Calculation engine</span><span>Test suite</span>
          </div>
          <dl>
            <div><dt>Local address</dt><dd>localhost:3002</dd></div>
            <div><dt>Source status</dt><dd><i /> Preserved</dd></div>
          </dl>
          <a className="module-open" href="http://localhost:3002" target="_blank" rel="noreferrer">
            Open operational MVP <span>↗</span>
          </a>
        </article>
      </section>

      <section className="panel source-inventory">
        <div className="panel-header">
          <div><h2>Source inventory</h2><p>What was found and how it is represented</p></div>
          <span className="inventory-badge">NON-DESTRUCTIVE</span>
        </div>
        <div className="inventory-row">
          <span className="inventory-state current">CURRENT</span>
          <div><b>AI Cost Lab · Platform edition</b><p>Primary PMM OS application and module library</p></div>
          <code>/app</code>
        </div>
        <div className="inventory-row">
          <span className="inventory-state archived">PRESERVED</span>
          <div><b>AI Cost Lab · Operational MVP</b><p>Independent historical implementation with its original structure</p></div>
          <code>/modules/ai-cost-lab-operational</code>
        </div>
        <div className="inventory-note">
          <span>i</span>
          <p><b>AI Cost Centre</b> was mentioned as a possible duplicate, but no separate source checkout was found. It is recorded in the repository inventory so it can be added later without replacing either Cost Lab version.</p>
        </div>
      </section>
    </div>
  );
}

function Overview({ currency, navigate }: { currency: "USD" | "SEK"; navigate: (view: View) => void }) {
  const spend = currency === "USD" ? "$39,842.19" : "421,965 kr";
  const alternate = currency === "USD" ? "421,965 SEK" : "$39,842.19 USD";

  return (
    <div className="view-stack">
      <section className="metric-grid">
        <article className="metric-card primary-metric">
          <div className="card-label"><span>Total AI spend</span><button aria-label="About total AI spend">i</button></div>
          <div className="metric-value">{spend}</div>
          <div className="metric-footer"><MetricDelta tone="negative">↑ 12.4%</MetricDelta><span>vs. last month</span><b>{alternate}</b></div>
          <div className="confidence-line"><span><i /> 96.2% trusted</span><button onClick={() => navigate("health")}>See confidence ↗</button></div>
        </article>
        <article className="metric-card">
          <div className="card-label"><span>Budget used</span><button aria-label="About budget">i</button></div>
          <div className="metric-value">59.8%</div>
          <div className="budget-row"><span>$39.8k of $66.7k</span><b>$26.8k left</b></div>
          <div className="progress-track"><i style={{ width: "59.8%" }} /></div>
          <div className="metric-footer"><MetricDelta tone="positive">4.7% under pace</MetricDelta><span>19 days elapsed</span></div>
        </article>
        <article className="metric-card">
          <div className="card-label"><span>Month-end forecast</span><button aria-label="About forecast">i</button></div>
          <div className="metric-value">$63,180</div>
          <div className="forecast-band"><span>Low $59.4k</span><i><b /></i><span>High $68.2k</span></div>
          <div className="metric-footer"><MetricDelta tone="positive">$3.5k under budget</MetricDelta><span>82% confidence</span></div>
        </article>
        <article className="metric-card">
          <div className="card-label"><span>Cost per success</span><button aria-label="About cost per success">i</button></div>
          <div className="metric-value">$0.184</div>
          <div className="metric-footer"><MetricDelta tone="positive">↓ 8.7%</MetricDelta><span>vs. last month</span></div>
          <div className="success-row"><span>216.7k successful runs</span><b>94.6% success</b></div>
        </article>
      </section>

      <section className="overview-grid">
        <article className="panel spend-panel">
          <div className="panel-header">
            <div><h2>Spend over time</h2><p>Daily cost by confidence class</p></div>
            <div className="legend">
              <span><i className="confirmed-dot" />Confirmed</span>
              <span><i className="reported-dot" />Provider reported</span>
              <span><i className="estimated-dot" />Estimated</span>
            </div>
          </div>
          <div className="chart-area">
            <div className="y-axis"><span>$1.6k</span><span>$1.2k</span><span>$800</span><span>$400</span><span>$0</span></div>
            <div className="bar-chart">
              {dailySpend.map((item) => (
                <div className="bar-column" key={item.day}>
                  <div className="bar-stack" aria-label={`${item.day}: $${item.confirmed + item.reported + item.estimated}`}>
                    <i className="estimated-bar" style={{ height: `${item.estimated / 16}px` }} />
                    <i className="reported-bar" style={{ height: `${item.reported / 8}px` }} />
                    <i className="confirmed-bar" style={{ height: `${item.confirmed / 5.5}px` }} />
                  </div>
                  <span>{item.day}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="chart-note"><span>Jul 24</span> Daily high driven by <b>Launch OS asset review</b> and <b>Narrative Builder</b>.</div>
        </article>

        <article className="panel source-panel">
          <div className="panel-header"><div><h2>Cost sources</h2><p>What makes up the total</p></div><button onClick={() => navigate("intelligence")}>Explore ↗</button></div>
          <div className="source-summary">
            <div className="donut"><div><b>$39.8k</b><span>Total</span></div></div>
            <div className="source-legend">
              <span><i className="provider-color" /><b>Model usage</b><em>$30,914 · 77.6%</em></span>
              <span><i className="tool-color" /><b>Tool calls</b><em>$4,126 · 10.4%</em></span>
              <span><i className="fixed-color" /><b>Fixed costs</b><em>$3,440 · 8.6%</em></span>
              <span><i className="other-color" /><b>Other</b><em>$1,362 · 3.4%</em></span>
            </div>
          </div>
          <div className="source-callout"><span>↗</span><p><b>Tool costs up 31%</b>Search enrichment grew faster than successful runs.</p></div>
        </article>
      </section>

      <section className="overview-grid lower">
        <article className="panel">
          <div className="panel-header"><div><h2>Top cost drivers</h2><p>Largest contributors this month</p></div><button onClick={() => navigate("intelligence")}>View breakdown ↗</button></div>
          <div className="driver-table">
            <div className="driver-head"><span>WORKFLOW</span><span>PROVIDER / MODEL</span><span>SUCCESS</span><span>COST</span><span>CHANGE</span></div>
            {[
              ["Message testing", "Anthropic · Claude 3.7", "96.8%", "$8,420", "↑ 18.2%"],
              ["Asset review", "Google · Gemini 2.5 Flash", "98.1%", "$6,184", "↑ 31.7%"],
              ["Interview analysis", "OpenAI · GPT-5 mini", "94.4%", "$4,891", "↓ 7.2%"],
              ["First draft", "OpenAI · GPT-5", "88.9%", "$4,102", "↑ 4.8%"],
            ].map((row) => (
              <div className="driver-row" key={row[0]}>
                <span><i>{row[0].slice(0, 2).toUpperCase()}</i><b>{row[0]}</b></span>
                <span>{row[1]}</span><span>{row[2]}</span><strong>{row[3]}</strong>
                <em className={row[4].startsWith("↓") ? "good" : ""}>{row[4]}</em>
              </div>
            ))}
          </div>
        </article>
        <article className="panel attention-panel">
          <div className="panel-header"><div><h2>Needs attention</h2><p>7 open issues across the cost pipeline</p></div><button onClick={() => navigate("health")}>All issues ↗</button></div>
          <div className="attention-list">
            <button onClick={() => navigate("health")}><i className="critical">!</i><span><b>Rate missing for Azure deployment</b><small>43 events · $— unresolved</small></span><em>Critical</em></button>
            <button onClick={() => navigate("health")}><i className="warning">↻</i><span><b>Anthropic billing feed is stale</b><small>Last synced 5h 18m ago</small></span><em>Warning</em></button>
            <button onClick={() => navigate("health")}><i className="warning">◇</i><span><b>Success signal coverage dropped</b><small>Pricing Lab · 81% → 64%</small></span><em>Warning</em></button>
          </div>
          <div className="attention-foot"><span><i /> 12 of 14 components healthy</span><b>Last check 2 minutes ago</b></div>
        </article>
      </section>
    </div>
  );
}

function Ledger({
  events,
  search,
  setSearch,
  statusFilter,
  setStatusFilter,
  setSelectedEvent,
}: {
  events: LedgerEvent[];
  search: string;
  setSearch: (value: string) => void;
  statusFilter: string;
  setStatusFilter: (value: string) => void;
  setSelectedEvent: (event: LedgerEvent) => void;
}) {
  return (
    <div className="view-stack">
      <section className="ledger-summary">
        <div><span>EVENTS</span><b>384,219</b><small>+14.2% from prior period</small></div>
        <div><span>CALCULATED COST</span><b>$36,711.80</b><small>92.1% of total spend</small></div>
        <div><span>UNRESOLVED</span><b className="danger-text">43 events</b><small>$1,013.22 potential exposure</small></div>
        <div><span>SUCCESS SIGNAL</span><b>94.6%</b><small>Coverage on 97.8% of events</small></div>
      </section>
      <section className="panel ledger-panel">
        <div className="ledger-toolbar">
          <div className="search-box"><span>⌕</span><input id="ledger-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search event ID, module, workflow, provider, or model…" /></div>
          <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option>All statuses</option>
            <option>Confirmed</option>
            <option>Provider reported</option>
            <option>Estimated</option>
            <option>Unresolved</option>
          </select>
          <button>Provider ▾</button><button>Module ▾</button><button>More filters <em>2</em></button>
        </div>
        <div className="active-filters"><span>Date: Jul 1–25 <button>×</button></span><span>Environment: Production <button>×</button></span><button>Clear all</button></div>
        <div className="ledger-table-wrap">
          <table className="ledger-table">
            <thead><tr><th>TIME</th><th>MODULE / WORKFLOW</th><th>PROVIDER / MODEL</th><th>TOKENS</th><th>OUTCOME</th><th>COST</th><th>CONFIDENCE</th><th /></tr></thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id} onClick={() => setSelectedEvent(event)}>
                  <td><b>{event.time}</b><small>Jul 25</small></td>
                  <td><b>{event.module}</b><small>{event.workflow} · {event.task}</small></td>
                  <td><b>{event.provider}</b><small>{event.model}</small></td>
                  <td>{event.tokens}</td>
                  <td>{event.success === true ? <span className="outcome success">✓ Success</span> : event.success === false ? <span className="outcome failed">× Failed</span> : <span className="outcome unknown">— Unknown</span>}</td>
                  <td><b>{event.cost}</b></td>
                  <td><StatusBadge status={event.status} /></td>
                  <td><button aria-label={`Open ${event.id}`}>›</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!events.length && <div className="empty-state"><span>⌕</span><h3>No usage events found</h3><p>Try a broader search or remove one of the active filters.</p></div>}
        </div>
        <div className="table-footer"><span>Showing {events.length} of 384,219 events</span><div><button disabled>←</button><button className="current">1</button><button>2</button><button>3</button><span>…</span><button>7685</button><button>→</button></div></div>
      </section>
    </div>
  );
}

function EventDrawer({ event, onClose }: { event: LedgerEvent; onClose: () => void }) {
  return (
    <div className="drawer-layer">
      <button className="drawer-scrim" aria-label="Close event details" onClick={onClose} />
      <aside className="event-drawer" aria-label="Usage event details">
        <div className="drawer-header"><div><p>USAGE EVENT</p><h2>{event.id}</h2></div><button onClick={onClose} aria-label="Close">×</button></div>
        <div className="drawer-status"><StatusBadge status={event.status} /><span>{event.success ? "✓ Successful run" : event.success === false ? "× Failed run" : "— Outcome unknown"}</span></div>
        <section><h3>Event context</h3><dl><div><dt>Occurred at</dt><dd>Jul 25, 2026 · {event.time} CEST</dd></div><div><dt>Module</dt><dd>{event.module}</dd></div><div><dt>Workflow</dt><dd>{event.workflow}</dd></div><div><dt>Task</dt><dd>{event.task}</dd></div><div><dt>Latency</dt><dd>{event.latency}</dd></div></dl></section>
        <section><h3>Provider usage</h3><dl><div><dt>Provider</dt><dd>{event.provider}</dd></div><div><dt>Model</dt><dd>{event.model}</dd></div><div><dt>Total tokens</dt><dd>{event.tokens}</dd></div><div><dt>Environment</dt><dd>Production · eu-north</dd></div></dl></section>
        <section className="calculation-card">
          <div className="calculation-title"><h3>Cost calculation</h3><b>{event.cost}</b></div>
          <code>{event.calculation}</code>
          <div><span>Rate version</span><button>{event.rate}</button></div>
          <div><span>FX rate</span><b>1 USD = 10.5910 SEK</b></div>
          <div><span>Evidence</span><b>{event.status === "Confirmed" ? "Invoice line matched" : event.status}</b></div>
        </section>
        <section><h3>Trace</h3><div className="trace-step done"><i>✓</i><span><b>Event received</b><small>Schema valid · signature verified</small></span></div><div className="trace-step done"><i>✓</i><span><b>Rate resolved</b><small>{event.rate}</small></span></div><div className={`trace-step ${event.status === "Confirmed" ? "done" : ""}`}><i>{event.status === "Confirmed" ? "✓" : "3"}</i><span><b>Provider reconciliation</b><small>{event.status === "Confirmed" ? "Matched Jul 25 billing export" : "Awaiting provider billing export"}</small></span></div></section>
        <div className="drawer-actions"><button>Open raw payload</button><button>Copy event ID</button></div>
      </aside>
    </div>
  );
}

function Intelligence() {
  const [dimension, setDimension] = useState("Workflow");
  const rows = [
    ["Message testing", "$8,420", "21.1%", "62.4k", "$0.135", "96.8%", "+18.2%"],
    ["Asset review", "$6,184", "15.5%", "91.8k", "$0.067", "98.1%", "+31.7%"],
    ["Interview analysis", "$4,891", "12.3%", "44.2k", "$0.111", "94.4%", "−7.2%"],
    ["First draft", "$4,102", "10.3%", "19.6k", "$0.209", "88.9%", "+4.8%"],
    ["Competitive scan", "$3,630", "9.1%", "114.3k", "$0.032", "97.2%", "+11.5%"],
  ];
  return (
    <div className="view-stack">
      <section className="analysis-hero">
        <div><span>PRIMARY COST DRIVER</span><h2>Message testing</h2><p>21.1% of total AI spend · mostly Claude 3.7 Sonnet</p></div>
        <div><span>BEST EFFICIENCY GAIN</span><h2>Interview analysis</h2><p>Cost per success improved 14.8% after routing change</p></div>
        <div><span>OPTIMIZATION OPPORTUNITY</span><h2>$4.2k / month</h2><p>Estimated savings from 3 high-confidence routing changes</p></div>
      </section>
      <section className="panel routing-panel">
        <div className="panel-header"><div><h2>Model routing performance</h2><p>Cost and success impact of active routing policies</p></div><button>Manage routing ↗</button></div>
        <div className="routing-grid">
          <div className="routing-card"><span className="policy-live"><i /> LIVE POLICY</span><h3>Research summarization</h3><p>Route short context to GPT-5 mini; long context to Claude 3.7 Sonnet.</p><div><span><b>−23.4%</b> cost / run</span><span><b>+0.8pp</b> success</span><span><b>18.2k</b> runs</span></div></div>
          <div className="routing-card"><span className="policy-live"><i /> LIVE POLICY</span><h3>Image understanding</h3><p>Gemini 2.5 Flash primary; GPT-5 fallback on low confidence.</p><div><span><b>−31.1%</b> cost / run</span><span><b>−0.2pp</b> success</span><span><b>41.6k</b> runs</span></div></div>
          <div className="routing-card recommendation"><span>RECOMMENDATION</span><h3>Draft generation</h3><p>Route low-complexity drafts to GPT-5 mini with quality-gated escalation.</p><div><b>Save $2.6k / mo</b><button>Review evidence</button></div></div>
        </div>
      </section>
      <section className="panel breakdown-panel">
        <div className="panel-header">
          <div><h2>Cost breakdown</h2><p>Compare spend, volume, and unit economics</p></div>
          <div className="segmented">
            {["Provider", "Model", "Workflow", "Task"].map((item) => <button key={item} className={dimension === item ? "selected" : ""} onClick={() => setDimension(item)}>{item}</button>)}
          </div>
        </div>
        <div className="intelligence-table">
          <div className="intel-row intel-head"><span>{dimension.toUpperCase()}</span><span>SPEND</span><span>SHARE</span><span>SUCCESSFUL RUNS</span><span>COST / SUCCESS</span><span>SUCCESS RATE</span><span>CHANGE</span></div>
          {rows.map((row, index) => <div className="intel-row" key={row[0]}><span><i style={{ width: `${100 - index * 13}%` }} /><b>{row[0]}</b></span>{row.slice(1).map((cell, cellIndex) => <span key={cell} className={cellIndex === 5 && cell.startsWith("−") ? "good" : ""}>{cell}</span>)}</div>)}
        </div>
      </section>
    </div>
  );
}

function Rates({ showToast }: { showToast: (message: string) => void }) {
  const [tab, setTab] = useState<"rates" | "fixed">("rates");
  return (
    <div className="view-stack">
      <section className="rate-summary">
        <article><span>ACTIVE RATE CARDS</span><b>28</b><small>Across 6 providers</small></article>
        <article><span>EXPIRING IN 30 DAYS</span><b className="warning-text">3</b><small>Renewal review needed</small></article>
        <article><span>FIXED MONTHLY COST</span><b>$3,440</b><small>8.6% of total spend</small></article>
        <article><span>LAST VERIFIED</span><b>Jul 24</b><small>Against provider pricing</small></article>
      </section>
      <section className="panel rate-panel">
        <div className="rate-tabs"><button className={tab === "rates" ? "active" : ""} onClick={() => setTab("rates")}>Provider & model rates</button><button className={tab === "fixed" ? "active" : ""} onClick={() => setTab("fixed")}>Fixed costs & subscriptions</button><span /><button className="primary-button" onClick={() => showToast(tab === "rates" ? "New rate form opened" : "New fixed cost form opened")}>+ Add {tab === "rates" ? "rate" : "fixed cost"}</button></div>
        {tab === "rates" ? (
          <>
            <div className="rate-toolbar"><div className="search-box"><span>⌕</span><input placeholder="Search provider, model, or version…" /></div><button>Active ▾</button><button>All providers ▾</button><button>Effective Jul 25, 2026 ▾</button></div>
            <div className="rate-list">
              <div className="rate-list-head"><span>PROVIDER / MODEL</span><span>INPUT / 1M</span><span>OUTPUT / 1M</span><span>CACHE / 1M</span><span>EFFECTIVE</span><span>VERSION</span><span>STATUS</span><span /></div>
              {[
                ["OA", "OpenAI", "GPT-5", "$1.25", "$8.00", "$0.125", "Jul 1, 2026 →", "v2026.07", "Active"],
                ["OA", "OpenAI", "GPT-5 mini", "$0.25", "$2.00", "$0.025", "Jul 1, 2026 →", "v2026.07", "Active"],
                ["AN", "Anthropic", "Claude 3.7 Sonnet", "$3.00", "$15.00", "$0.30", "Jun 15, 2026 →", "v2026.06.1", "Active"],
                ["GO", "Google", "Gemini 2.5 Flash", "$0.15", "$0.60", "$0.0375", "Jun 1, 2026 →", "v2026.06", "Active"],
                ["AZ", "Azure OpenAI", "o4-mini · sweden-prod", "$1.10", "$4.40", "—", "Aug 1, 2026 →", "v2026.08-draft", "Scheduled"],
              ].map((row) => <div className="rate-list-row" key={row[2]}><span><i>{row[0]}</i><b>{row[1]}<small>{row[2]}</small></b></span>{row.slice(3, 8).map((cell) => <span key={cell}>{cell}</span>)}<span><em className={row[8] === "Active" ? "active" : "scheduled"}><i />{row[8]}</em></span><button>•••</button></div>)}
            </div>
          </>
        ) : (
          <div className="fixed-cost-grid">
            {[
              ["OpenAI Scale Tier", "Committed throughput", "$1,500", "Monthly", "AI platform"],
              ["Perplexity Enterprise Pro", "Search API subscription", "$840", "Monthly", "Research Hub"],
              ["LangSmith Plus", "Tracing & evaluations", "$650", "Monthly", "Shared platform"],
              ["Azure reserved capacity", "Sweden Central deployment", "$450", "Monthly", "Pricing Lab"],
            ].map((row) => <article key={row[0]}><div><span>{row[4].slice(0, 2).toUpperCase()}</span><i className="active"><b /></i></div><h3>{row[0]}</h3><p>{row[1]}</p><strong>{row[2]} <small>/ {row[3].toLowerCase()}</small></strong><footer><span>{row[4]}</span><button>Manage</button></footer></article>)}
          </div>
        )}
      </section>
      <aside className="audit-note"><span>⌁</span><div><b>Historical totals are protected</b><p>Each event keeps the exact rate version and FX rate used at calculation time. Editing a future rate never silently changes the past.</p></div><button>View audit policy ↗</button></aside>
    </div>
  );
}

function Health({ navigate }: { navigate: (view: View) => void }) {
  return (
    <div className="view-stack">
      <section className="health-banner">
        <div className="health-score"><div><b>86</b><span>/100</span></div></div>
        <div><span>OPERATIONAL HEALTH</span><h2>Healthy, with 2 components degraded</h2><p>Costs remain trustworthy overall. One missing rate and one stale billing feed need attention.</p></div>
        <button>Run checks now ↻</button>
      </section>
      <section className="health-layout">
        <div className="panel component-panel">
          <div className="panel-header"><div><h2>Component health</h2><p>Live checks across the cost pipeline</p></div><span className="healthy-pill"><i /> 12 healthy</span></div>
          <div className="component-grid">
            {[
              ["Event API", "Healthy", "99.99% · 84 ms", "✓"],
              ["Rate resolver", "Degraded", "43 unresolved", "!"],
              ["Cost calculator", "Healthy", "384k calculated", "✓"],
              ["FX rate feed", "Healthy", "Updated 06:05", "✓"],
              ["OpenAI billing", "Healthy", "Synced 09:58", "✓"],
              ["Anthropic billing", "Degraded", "5h 18m stale", "!"],
              ["Google billing", "Healthy", "Synced 10:01", "✓"],
              ["Success signals", "Healthy", "97.8% coverage", "✓"],
            ].map((item) => <div className={`component ${item[1].toLowerCase()}`} key={item[0]}><i>{item[3]}</i><span><b>{item[0]}</b><small>{item[2]}</small></span><em>{item[1]}</em></div>)}
          </div>
        </div>
        <aside className="panel trust-panel">
          <div className="panel-header"><div><h2>Total trust</h2><p>By evidence class</p></div></div>
          <div className="trust-total"><b>96.2%</b><span>trusted cost</span></div>
          <div className="trust-row"><span><i className="confirmed-dot" />Confirmed</span><b>$31,482.16</b><em>79.0%</em></div>
          <div className="trust-row"><span><i className="reported-dot" />Provider reported</span><b>$6,841.20</b><em>17.2%</em></div>
          <div className="trust-row"><span><i className="estimated-dot" />Estimated</span><b>$1,518.83</b><em>3.8%</em></div>
          <div className="trust-row"><span><i className="unresolved-dot" />Unresolved</span><b>$—</b><em>43 evt</em></div>
        </aside>
      </section>
      <section className="panel issues-panel">
        <div className="panel-header"><div><h2>Open issues</h2><p>7 items requiring review</p></div><div className="segmented"><button className="selected">Open 7</button><button>Resolved</button><button>All</button></div></div>
        <div className="issue-list">
          {[
            ["P0", "Missing rate", "No rate matches Azure deployment sweden-prod-07", "Rate resolver", "43 events", "12m ago", "Add mapping"],
            ["P1", "Stale source", "Anthropic billing feed has not synced in 5h 18m", "Billing sync", "$2.8k pending", "34m ago", "Retry sync"],
            ["P1", "Coverage drop", "Success signal coverage below 70% in Pricing Lab", "Telemetry", "1,842 events", "1h ago", "Inspect events"],
            ["P2", "Cost anomaly", "Tool spend is 2.4× above the 14-day baseline", "Competitive Intel", "+$384 today", "2h ago", "View driver"],
          ].map((row) => <div className="issue-row" key={row[2]}><span className={row[0].toLowerCase()}>{row[0]}</span><div><b>{row[1]}</b><p>{row[2]}</p></div><span><small>COMPONENT</small>{row[3]}</span><span><small>IMPACT</small>{row[4]}</span><span><small>DETECTED</small>{row[5]}</span><button onClick={() => row[6] === "Inspect events" ? navigate("ledger") : undefined}>{row[6]} →</button></div>)}
        </div>
      </section>
    </div>
  );
}

function Ingestion({ showToast }: { showToast: (message: string) => void }) {
  const [language, setLanguage] = useState("TypeScript");
  const code = language === "TypeScript"
    ? `await fetch("/api/v1/usage-events", {\n  method: "POST",\n  headers: {\n    "Authorization": \`Bearer \${AI_COST_LAB_TOKEN}\`,\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({\n    event_id: crypto.randomUUID(),\n    occurred_at: new Date().toISOString(),\n    module: "positioning-lab",\n    workflow: "message-testing",\n    task: "synthesize-evidence",\n    provider: "anthropic",\n    model: "claude-3-7-sonnet",\n    input_tokens: 62480,\n    output_tokens: 11720,\n    success: true\n  })\n});`
    : `curl -X POST "$PMM_OS_URL/api/v1/usage-events" \\\n+  -H "Authorization: Bearer $AI_COST_LAB_TOKEN" \\\n+  -H "Content-Type: application/json" \\\n+  -d '{"event_id":"evt_01K...","module":"positioning-lab",\n+       "workflow":"message-testing","task":"synthesize-evidence",\n+       "provider":"anthropic","model":"claude-3-7-sonnet",\n+       "input_tokens":62480,"output_tokens":11720,"success":true}'`;
  return (
    <div className="view-stack">
      <section className="ingestion-status">
        <div><i>✓</i><span><b>Ingestion API operational</b><small>99.99% availability · p95 latency 84 ms</small></span></div>
        <span>Last event <b>18 seconds ago</b></span>
        <span>Today <b>18,429 accepted</b></span>
        <span>Rejected <b className="danger-text">12</b></span>
      </section>
      <section className="ingestion-grid">
        <article className="panel quickstart">
          <div className="panel-header"><div><h2>Send a usage event</h2><p>Use the same contract from every AI-powered module.</p></div><a href="/api/v1/usage-events">API reference ↗</a></div>
          <div className="endpoint"><span>POST</span><code>/api/v1/usage-events</code><button onClick={() => { navigator.clipboard?.writeText("/api/v1/usage-events"); showToast("Endpoint copied"); }}>Copy</button></div>
          <div className="code-tabs"><button className={language === "TypeScript" ? "active" : ""} onClick={() => setLanguage("TypeScript")}>TypeScript</button><button className={language === "cURL" ? "active" : ""} onClick={() => setLanguage("cURL")}>cURL</button><span /><button onClick={() => { navigator.clipboard?.writeText(code); showToast("Code sample copied"); }}>Copy code</button></div>
          <pre><code>{code}</code></pre>
          <div className="contract-note"><span>i</span><p><b>Cost is optional at ingestion.</b> If omitted, AI Cost Lab resolves the effective rate, calculates the cost, records the rate version, and flags anything it cannot resolve.</p></div>
        </article>
        <aside className="view-stack">
          <article className="panel key-card">
            <div className="panel-header"><div><h2>Authentication</h2><p>Bearer token · server-to-server</p></div><span className="active-key"><i /> Active</span></div>
            <label>PRODUCTION KEY</label><div className="masked-key"><code>pmm_live_••••••••••••7K2M</code><button onClick={() => showToast("Use module settings to rotate this key")}>•••</button></div>
            <dl><div><dt>Created</dt><dd>Jun 12, 2026</dd></div><div><dt>Last used</dt><dd>18 seconds ago</dd></div><div><dt>Scope</dt><dd>usage:write</dd></div></dl>
            <button className="secondary-button full" onClick={() => showToast("Key rotation flow opened")}>Rotate key</button>
          </article>
          <article className="panel coverage-card">
            <div className="panel-header"><div><h2>Module coverage</h2><p>12 of 14 modules reporting</p></div><b>86%</b></div>
            <div className="progress-track"><i style={{ width: "86%" }} /></div>
            <div><span><i className="success-dot" />Positioning Lab</span><b>Healthy</b></div><div><span><i className="success-dot" />Research Hub</span><b>Healthy</b></div><div><span><i className="warning-dot" />Pricing Lab</span><b>Partial</b></div><div><span><i className="neutral-dot" />Win/Loss</span><b>Not connected</b></div>
            <button>View all modules →</button>
          </article>
        </aside>
      </section>
      <section className="panel schema-panel">
        <div className="panel-header"><div><h2>Event contract</h2><p>Stable core fields with room for provider-specific metadata.</p></div><span className="version-pill">v1 · Current</span></div>
        <div className="schema-grid">
          {[
            ["event_id", "string", "required", "Unique idempotency key"],
            ["occurred_at", "ISO 8601", "required", "When the AI task ran"],
            ["module · workflow · task", "string", "required", "Product context and cost ownership"],
            ["provider · model", "string", "required", "Routing and rate resolution"],
            ["input_tokens · output_tokens", "integer", "conditional", "Usage basis for token-priced models"],
            ["success", "boolean", "recommended", "Enables cost-per-success analysis"],
            ["reported_cost_usd", "number", "optional", "Provider-reported cost when available"],
            ["metadata", "object", "optional", "Tool calls, cache, region, and custom tags"],
          ].map((row) => <div key={row[0]}><code>{row[0]}</code><span>{row[1]}</span><em className={row[2]}>{row[2]}</em><p>{row[3]}</p></div>)}
        </div>
      </section>
    </div>
  );
}
