import { WorkingContextLink as Link } from "./rail/working-context-link";
import type { ReactNode } from "react";
import type {
  CiEvidenceSummary,
  CiInsight,
  CiSource,
} from "../lib/competitive-intelligence/types";
import { Badge } from "./ui";

export function formatCiDate(value: string | null) {
  if (!value) return "Not available";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function SourceStatus({ source }: { source: CiSource }) {
  const tone =
    source.latestStatus === "captured" || source.latestStatus === "unchanged"
      ? "positive"
      : source.latestStatus === "not_checked" || source.latestStatus === "scanning"
        ? "neutral"
        : "warning";
  return <Badge tone={tone}>{source.latestStatus.replaceAll("_", " ")}</Badge>;
}

export function EvidenceCard({ evidence }: { evidence: CiEvidenceSummary }) {
  return (
    <Link prefetch={false} className="ci-record-card" href={`/competitive-intelligence/evidence/${evidence.id}`}>
      <div className="ci-record-topline">
        <span>{evidence.companyName}{evidence.companyStatus === "archived" ? " · archived/read-only" : ""}</span>
        <Badge tone={evidence.processingStatus === "completed" ? "positive" : evidence.processingStatus === "unresolved" ? "warning" : "neutral"}>
          {evidence.processingStatus.replaceAll("_", " ")}
        </Badge>
      </div>
      <h3>{evidence.title}</h3>
      <p>
        Version {evidence.versionNumber} · {formatCiDate(evidence.publishedAt ?? evidence.retrievedAt)}
      </p>
      <div className="ci-tag-row">
        {evidence.categories.slice(0, 4).map((category) => (
          <span key={category}>{category}</span>
        ))}
        {evidence.duplicateOfId ? <span>Exact duplicate linked</span> : null}
      </div>
    </Link>
  );
}

export function InsightCard({ insight }: { insight: CiInsight }) {
  return (
    <Link prefetch={false} className="ci-insight-card" href={`/competitive-intelligence/insights/${insight.id}`}>
      <div className="ci-score" aria-label={`Score ${insight.finalScore} out of 100`}>
        <strong>{insight.finalScore}</strong>
        <span>/100</span>
      </div>
      <div>
        <div className="ci-record-topline">
          <span>{insight.companyName}</span>
          <span>{formatCiDate(insight.generatedAt)}</span>
        </div>
        <h3>{insight.title}</h3>
        <p>{insight.summary}</p>
        <div className="ci-tag-row">
          {insight.categories.slice(0, 4).map((category) => (
            <span key={category}>{category.replaceAll("-", " ")}</span>
          ))}
        </div>
      </div>
    </Link>
  );
}

export function ScoreBreakdown({ insight }: { insight: CiInsight }) {
  const governance = insight.companyCategory === "industry_governance" || Boolean(insight.complianceType);
  const scores: Array<[string, number]> = [
    // "Strategic importance" is competitor framing; for governance it ranks but is not shown.
    ...(governance ? [] : [["Strategic importance", insight.strategicImportance] as [string, number]]),
    ["PMM relevance", insight.relevance],
    ["Confidence", insight.confidence],
    ["Evidence quality", insight.evidenceQuality],
    ["Novelty", insight.novelty],
    ["Recency", insight.recency],
    ["User feedback", insight.feedbackScore],
  ];
  return (
    <div className="ci-score-breakdown">
      {scores.map(([label, value]) => (
        <div key={label}>
          <div><span>{label}</span><strong>{value}</strong></div>
          <span className="ci-score-track"><span style={{ width: `${value}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

export function BriefContent({ markdown }: { markdown: string }) {
  const lines = markdown.split("\n");
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  function flushList() {
    if (!list.length) return;
    const items = list;
    list = [];
    blocks.push(
      <ul key={`list-${blocks.length}`}>
        {items.map((item, index) => <li key={`${item}-${index}`}>{inline(item)}</li>)}
      </ul>,
    );
  }
  function inline(value: string) {
    const parts = value.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
    return parts.map((part, index) => {
      const bold = part.match(/^\*\*([^*]+)\*\*$/);
      if (bold) return <strong key={index}>{bold[1]}</strong>;
      const code = part.match(/^`([^`]+)`$/);
      if (code) return <code key={index}>{code[1]}</code>;
      const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (link) return <a key={index} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
      return part;
    });
  }
  for (const line of lines) {
    if (line.startsWith("- ")) {
      list.push(line.slice(2));
      continue;
    }
    flushList();
    if (line.startsWith("# ")) {
      blocks.push(<h1 key={blocks.length}>{line.slice(2)}</h1>);
    } else if (line.startsWith("## ")) {
      blocks.push(<h2 key={blocks.length}>{line.slice(3)}</h2>);
    } else if (line.trim()) {
      blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    }
  }
  flushList();
  return <article className="ci-brief-content">{blocks}</article>;
}
