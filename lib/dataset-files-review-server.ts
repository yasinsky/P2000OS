import { normalizeEvidenceText } from "./competitive-intelligence/content";
import { getCiRepository } from "./competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "./competitive-intelligence/service";
import { CiValidationError } from "./competitive-intelligence/types";
import {
  FINDING_KINDS, RESOLUTIONS, buildReviewRecord, existingToDismiss, incomingToDismiss, supersededEvidenceId, unresolved,
  type Finding, type FindingKind, type Resolution, type ReviewRecord,
} from "./dataset-files-compare";
import { compareDraft } from "./dataset-files-compare-server";
import { confirmCapturedEmail } from "./dataset-files-import";
import { classifyRelease, storeReleaseEntry } from "./dataset-files-release";
import { splitStatements } from "./statements";

// Confirmation of a reviewed upload. The server re-derives the findings from the submitted text, so a decision can
// only refer to a real pair; nothing here edits stored evidence. A correction is a new version that points at the
// one it replaces, and statements a decision retires are archived (restorable), never deleted.

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function parseFields(value: unknown): { documentType: string; product: string; sourceUrl: string } {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return { documentType: text(raw.documentType, 80), product: text(raw.product, 120), sourceUrl: text(raw.sourceUrl, 2000) };
}

function parseDecisions(value: unknown): { resolutions: Record<string, Resolution>; kinds: Record<string, FindingKind> } {
  const raw = (value && typeof value === "object" ? value : {}) as { resolutions?: Record<string, unknown>; kinds?: Record<string, unknown> };
  const resolutions: Record<string, Resolution> = {};
  const kinds: Record<string, FindingKind> = {};
  for (const [id, resolution] of Object.entries(raw.resolutions ?? {})) if ((RESOLUTIONS as readonly unknown[]).includes(resolution)) resolutions[id] = resolution as Resolution;
  for (const [id, kind] of Object.entries(raw.kinds ?? {})) if ((FINDING_KINDS as readonly unknown[]).includes(kind)) kinds[id] = kind as FindingKind;
  return { resolutions, kinds };
}

async function review(companyId: string, content: string, rawReview: unknown): Promise<{ record: ReviewRecord & { comparisonUnavailable?: true }; supersedes: { id: string; versionNumber: number } | null }> {
  const { resolutions, kinds } = parseDecisions(rawReview);
  const now = new Date().toISOString();
  let findings: Finding[] = [];
  let existing: Awaited<ReturnType<typeof compareDraft>>["existing"] = [];
  let unavailable = false;
  try {
    ({ findings, existing } = await compareDraft(companyId, content));
  } catch {
    unavailable = true;
  }
  findings = findings.map((finding) => (kinds[finding.id] && kinds[finding.id] !== finding.kind ? { ...finding, kind: kinds[finding.id], by: "ai" as const } : finding));
  const open = unresolved(findings, resolutions);
  if (open.length) throw new CiValidationError(`Resolve ${open.length} contradiction${open.length === 1 ? "" : "s"} before adding this file.`, "RESOLUTION_REQUIRED", 409);
  const record = buildReviewRecord(findings, resolutions, now);
  const replaced = supersededEvidenceId(record, new Map(existing.map((item) => [`${item.kind}:${item.id}`, item])));
  const previous = replaced ? await getCiRepository().getEvidence(replaced) : null;
  return {
    record: unavailable ? { ...record, comparisonUnavailable: true } : record,
    supersedes: previous && previous.companyId === companyId ? { id: previous.id, versionNumber: previous.versionNumber } : null,
  };
}

async function applyDecisions(evidenceId: string, content: string, record: ReviewRecord) {
  const repository = getCiRepository();
  const now = new Date().toISOString();
  const statements = splitStatements(normalizeEvidenceText(content)).map((statement) => statement.toLowerCase());
  for (const statement of incomingToDismiss(record)) {
    const index = statements.indexOf(statement.toLowerCase());
    if (index >= 0) await repository.archiveEntity("statement", `${evidenceId}#${index}`, now, { text: statement });
  }
  for (const item of existingToDismiss(record)) await repository.archiveEntity("statement", item.id, now, { text: item.text });
}

function releaseEntry(input: Record<string, unknown>, fields: ReturnType<typeof parseFields>, content: string) {
  const raw = input.releaseNote as Record<string, unknown>;
  const sourceUrl = fields.sourceUrl || text(raw.sourceUrl, 2000);
  try {
    const url = new URL(sourceUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("scheme");
  } catch { throw new CiValidationError("The source URL must be an http(s) address.", "RELEASE_SOURCE_URL_INVALID", 400); }
  const published = text(input.publishedAt, 40) || text(raw.published, 40);
  const lastEdited = text(raw.lastEdited, 40) || published;
  if (Number.isNaN(Date.parse(published)) || Number.isNaN(Date.parse(lastEdited))) throw new CiValidationError("Dates must be valid.", "RELEASE_DATE_INVALID", 400);
  const body = normalizeEvidenceText(content);
  if (!body) throw new CiValidationError("The entry has no body.", "RELEASE_BODY_EMPTY", 400);
  const file = (input.file ?? {}) as Record<string, unknown>;
  return {
    id: text(raw.entryId, 200), vendor: text(raw.vendor, 200), type: fields.documentType || text(raw.type, 80), product: fields.product || text(raw.product, 200),
    sourceUrl, published, lastEdited, contentHash: text(raw.contentHash, 200), title: text(input.title, 300) || "Release notes", body, fileName: text(file.name, 300) || "release-notes.md",
  };
}

/** Stores one reviewed upload (file, captured email or release-notes entry) after the decisions are checked. */
export async function confirmReviewedUpload(input: Record<string, unknown>) {
  const companyId = typeof input.companyId === "string" ? input.companyId : "";
  const content = typeof input.content === "string" ? input.content : "";
  const fields = parseFields(input.fields);
  const { record, supersedes } = companyId && content ? await review(companyId, content, input.review) : { record: null, supersedes: null };
  const trusted = { ...(record ? { review: record as unknown as Record<string, unknown> } : {}), ...(supersedes ? { supersedes } : {}), fields };
  const { review: _client, fields: _fields, releaseNote, ...clientInput } = input;
  void _client; void _fields;
  const plain: Record<string, unknown> = { ...clientInput, ...(fields.sourceUrl ? { originalUrl: fields.sourceUrl } : {}) };

  if (releaseNote && typeof releaseNote === "object") {
    const company = await getCiRepository().getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    const entry = releaseEntry(input, fields, content);
    const verdict = await classifyRelease({ entryId: entry.id, vendor: entry.vendor, type: entry.type, product: entry.product, sourceUrl: entry.sourceUrl, published: entry.published, lastEdited: entry.lastEdited, contentHash: entry.contentHash, status: "new" }, companyId, undefined);
    if (verdict.status === "skipped") throw new CiValidationError(`This release-notes entry is ${verdict.reason}.`, "RELEASE_ALREADY_STORED", 409);
    const file = (input.file ?? {}) as Record<string, unknown>;
    const evidenceId = await storeReleaseEntry({
      companyId, entry, supersedes,
      extraMetadata: { fields, ...(record ? { review: record } : {}), file: { name: entry.fileName, type: "md", pages: 1, sender: null, ...(file.asset ? { asset: file.asset } : {}) } },
    });
    const labels = Array.isArray(input.labels) ? input.labels.filter((label): label is string => typeof label === "string" && Boolean(label.trim())).map((label) => label.trim().slice(0, 40)).slice(0, 20) : [];
    if (labels.length) await getCiRepository().setEvidenceLabels(evidenceId, labels, new Date().toISOString());
    if (record) await applyDecisions(evidenceId, entry.body, record);
    return { evidenceId, status: "added" as const, duplicateOfId: null };
  }

  const result = plain.emailId ? await confirmCapturedEmail(plain, trusted)
    : { ...await getCompetitiveIntelligenceService().capturePlainText(plain, trusted), status: "added" as const };
  if (record && result.status === "added") await applyDecisions(result.evidenceId, typeof plain.content === "string" ? plain.content : content, record);
  return result;
}
