import { guessCompany, suggestLabels, type CompanyCandidate, type FileDraft } from "../dataset-files";

/** A page read from a link a person pasted into Slack. */
export interface LinkPage { title: string; finalUrl: string; text: string; transport: string }

export const MAX_LINKS_PER_MESSAGE = 3;
const MAX_LINK_TEXT = 150_000;
const SLACK_HOSTS = /(^|\.)(slack\.com|slack-files\.com|slack-edge\.com)$/i;

/** Slack wraps links as <https://host/path|label> and escapes & < >. Returns distinct web links, Slack's own excluded. */
export function extractUrls(text: string | undefined): string[] {
  const found: string[] = [];
  for (const match of (text ?? "").matchAll(/<(https?:\/\/[^>|\s]+)(?:\|[^>]*)?>/gi)) {
    const raw = match[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    try {
      const url = new URL(raw);
      if (SLACK_HOSTS.test(url.hostname)) continue;
      const href = url.toString();
      if (!found.includes(href)) found.push(href);
    } catch { /* not a link */ }
  }
  return found;
}

export const hostLabel = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "link"; } };

/** The page becomes a Markdown draft with its source address kept, so it is confirmed like any file. */
export function linkDraft(page: LinkPage, companies: CompanyCandidate[], today: string): FileDraft {
  const host = hostLabel(page.finalUrl);
  const name = `${host}${new URL(page.finalUrl).pathname}`.replace(/\/+$/, "").slice(0, 120) + ".md";
  const body = page.text.slice(0, MAX_LINK_TEXT);
  const markdown = `# ${page.title}\n\nSource: ${page.finalUrl}\n\n${body}`;
  const guess = guessCompany(companies, { senderEmail: `page@${host}`, fileName: name, subject: page.title, text: body });
  return {
    name, type: "md", textReady: true, date: today, pages: 1, title: page.title.slice(0, 300), markdown,
    sourceHtml: null, sender: null, companyId: guess.companyId, confidence: guess.confidence,
    labels: suggestLabels(`${page.title}\n${body}`),
    fields: { documentType: "", product: "", sourceUrl: page.finalUrl },
  };
}
