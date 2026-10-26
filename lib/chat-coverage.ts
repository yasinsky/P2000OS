import type { Statement } from "./statements";

export const MAX_CHAT_STATEMENTS = 120;
export const MAX_QUESTION_CHARS = 500;

export type ChatCoverage = {
  eligible: number;
  included: number;
  sources: number;
  companies: { id: string; name: string; eligible: number; included: number }[];
};

export function planChatInput(statements: Statement[]) {
  const included = statements.slice(0, MAX_CHAT_STATEMENTS);
  const selected = new Set(included.map((statement) => statement.id));
  const companies = new Map<string, ChatCoverage["companies"][number]>();
  for (const statement of statements) {
    const company = companies.get(statement.companyId) ?? { id: statement.companyId, name: statement.companyName, eligible: 0, included: 0 };
    company.eligible++;
    if (selected.has(statement.id)) company.included++;
    companies.set(company.id, company);
  }
  const coverage: ChatCoverage = {
    eligible: statements.length, included: included.length,
    sources: new Set(included.map((statement) => statement.evidenceId)).size,
    companies: [...companies.values()],
  };
  return { statements: included, coverage };
}

export function chatCoverageText(coverage: ChatCoverage, state: "planned" | "completed" | "unresolved" = "planned"): string {
  const limited = coverage.companies.filter((company) => company.included < company.eligible);
  const label = state === "completed" ? "Read" : state === "unresolved" ? "Selected input (reading not confirmed):" : "Will read";
  return `${label} ${coverage.included} of ${coverage.eligible} eligible statements on this page · ${coverage.sources} sources.${limited.length ? ` Partial coverage: ${limited.map((company) => `${company.name} (${company.included}/${company.eligible})`).join(", ")}.` : ""}`;
}
