import type { EmailIntakeRawLink } from "./types";

export interface RedactedBody {
  text: string;
  placeholders: Map<string, string>;
}

// Replaces every occurrence of each link's own URL in bodyText with a short,
// stable placeholder (indexed to match deterministicLinks, which the AI
// already receives verbatim and separately). Marketing emails routinely
// repeat the same 500+ character ESP tracking URL a dozen times, which was
// blowing both the analysis latency budget and the chat cost estimate on
// pure token bloat. The link's own url field is never altered anywhere else
// — only excluded from the prose text handed to the model.
export function redactLinksForAnalysis(bodyText: string, links: EmailIntakeRawLink[]): RedactedBody {
  const placeholders = new Map<string, string>();
  let text = bodyText;
  links.forEach((link, index) => {
    if (!link.url || !text.includes(link.url)) return;
    const placeholder = `[link ${index + 1}: ${shortHostLabel(link.url)}]`;
    placeholders.set(placeholder, link.url);
    text = text.split(link.url).join(placeholder);
  });
  return { text, placeholders };
}

function shortHostLabel(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "link";
  }
}
