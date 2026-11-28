/**
 * Captured pages that are really an error or challenge page ("404 | Workiva", "Access denied",
 * "Just a moment...") look like readable evidence but say nothing about the company. Pure rules,
 * so the Files list, analysis guard and statement sources agree. Short bodies only: a long page
 * that merely mentions "404" is left alone.
 */

/** A person looked at the page and said it is usable; stored as an ordinary file label. */
export const USABLE_LABEL = "Checked: usable";

const TITLE_SIGNAL = /^\s*(?:error\s*)?[45]\d\d\b|\b404\b\s*[|\-–:]|page not found|not found|access denied|forbidden|just a moment|attention required|service unavailable/i;
const BODY_SIGNAL = /(page (?:you are looking for )?(?:was )?not found|404|403 forbidden|access denied|verify you are (?:a )?human|enable javascript and cookies|checking your browser|request blocked|this page (?:can.t|cannot) be found)/i;

export const ERROR_PAGE_TITLE_MAX_BODY = 2000;
export const ERROR_PAGE_BODY_MAX_BODY = 1200;

export function detectErrorPage(input: { title: string; text: string }): string | null {
  const body = input.text.trim();
  if (TITLE_SIGNAL.test(input.title) && body.length < ERROR_PAGE_TITLE_MAX_BODY) return "The page title reads like an error page and there is very little text.";
  if (body.length < ERROR_PAGE_BODY_MAX_BODY && BODY_SIGNAL.test(body.slice(0, 500))) return "The text reads like an error or access-check page.";
  return null;
}

export function looksLikeErrorPage(input: { title: string; text: string; labels?: readonly string[] }): string | null {
  if (input.labels?.includes(USABLE_LABEL)) return null;
  return detectErrorPage(input);
}

/**
 * SQL mirror of the rules for places that page in the database (statement sources, attention
 * filter). Slightly looser on titles; the JS rules decide what the status says.
 */
export const ERROR_PAGE_SQL = `(
  length(trim(e.normalized_content)) < ${ERROR_PAGE_TITLE_MAX_BODY}
  AND (lower(e.title) LIKE '404%' OR lower(e.title) LIKE '403%' OR lower(e.title) LIKE '500%' OR lower(e.title) LIKE 'error 4%' OR lower(e.title) LIKE 'error 5%'
    OR lower(e.title) LIKE '%404 |%' OR lower(e.title) LIKE '%not found%' OR lower(e.title) LIKE '%access denied%' OR lower(e.title) LIKE '%forbidden%'
    OR lower(e.title) LIKE '%just a moment%' OR lower(e.title) LIKE '%attention required%' OR lower(e.title) LIKE '%service unavailable%')
  AND NOT EXISTS (SELECT 1 FROM ci_evidence_labels ul WHERE ul.evidence_id = e.id AND ul.label = '${USABLE_LABEL}')
)`;
