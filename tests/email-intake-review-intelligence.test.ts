import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { AiReasoningRouter } from "../lib/ai-routing/router";
import { regenerateEmailAnalysis } from "../lib/email-intake/analysis";
import {
  buildEmailAnalysisPart1TaskOptions,
  buildEmailAnalysisPart2TaskOptions,
  validateEmailAnalysisOutput,
} from "../lib/email-intake/analysis-output";
import { validateEmailChatOutput } from "../lib/email-intake/chat";
import { extractHtmlEvidence } from "../lib/email-intake/raw-evidence";
import { buildEmailSemanticSegments } from "../lib/email-intake/semantic-index";
import {
  createEmailBodyComment,
  createEmailNoteSupplement,
  EmailReviewError,
  type EmailReviewRepository,
  updateEmailBodyComment,
} from "../lib/email-intake/review-service";
import type {
  EmailIntakeAnalysis,
  EmailIntakeAnalysisOutput,
  EmailIntakeBodyComment,
  EmailIntakeDetail,
  EmailIntakeNoteEntry,
} from "../lib/email-intake/types";

const email = {
  id: "email-1",
  subject: "Campaign launch",
  bodyText: "Alpha beta gamma. Launch on Friday.",
} as EmailIntakeDetail;

const inferred = (value: string | null, confidence = .8) => ({ value, confidence, uncertainty: confidence < .75 ? "Limited evidence." : null });

function competitiveOutput(): EmailIntakeAnalysisOutput {
  return {
    executiveBrief: { whatHappened: "A product launch was announced.", whyItMatters: "It adds a current product signal.", genuinelyNew: "Friday timing is newly stated.", whatToTrack: ["Launch follow-up"], strategySignal: "The company is emphasizing release momentum.", confidence: .86, uncertainty: null },
    rawExtraction: { sender: "Acme", company: "Acme", campaignName: null, subject: "Campaign launch", publicationDate: null, ctas: [], links: [], images: [], presenters: [], products: ["Alpha"], brands: ["Acme"], partnerCompanies: [], eventType: null, contentFormat: "Announcement", attachments: [] },
    businessInterpretation: {
      campaign: { campaignType: inferred("Product launch"), primaryObjective: inferred("Awareness"), secondaryObjective: inferred(null, .4), targetAudience: inferred("Prospective buyers"), expectedConversion: inferred("Product page visit"), callToAction: inferred(null, .4), businessStage: inferred("Launch"), marketingMotion: inferred("Demand generation"), expectedFollowUpSequence: inferred("Launch reminder") },
      funnelStage: inferred("Awareness"), targetPersonas: [{ name: "Product leader", priority: "primary", buyingRole: "Champion", confidence: .72, uncertainty: "Persona is inferred from the launch context." }], targetIndustries: [], buyingCommittee: [], customerMaturity: inferred(null, .3), businessGoals: [inferred("Launch awareness")], messagingStrategy: inferred("Lead with launch timing"), positioningStrategy: inferred("Release momentum"), competitiveNarrative: inferred("Active product investment"), likelyInternalKpi: inferred("Click-through rate"),
    },
    evidenceObjects: [{ evidenceType: "product_signal", normalizedTitle: "Alpha launch timing", description: "Alpha is scheduled to launch Friday.", supportingQuote: "Launch on Friday.", confidence: .96, semanticTags: ["launch", "product"], sourceParagraph: "Alpha beta gamma. Launch on Friday.", extractedEntities: ["Alpha"], claimNature: "explicit" }],
    narrative: { changeType: "first_observation", whatChanged: "This is the first observed campaign.", genuinelyNew: ["Launch timing"], reinforcedThemes: [], priorEmailIds: [], timeline: [{ emailId: "current", date: null, theme: "Product launch", description: "Alpha launch timing enters the timeline." }], confidence: .9, uncertainty: null },
    knowledgeGraph: { nodes: [{ id: "company-acme", type: "company", label: "Acme", confidence: .9 }, { id: "product-alpha", type: "product", label: "Alpha", confidence: .9 }], edges: [{ sourceId: "company-acme", targetId: "product-alpha", relationship: "launches", confidence: .9, evidenceQuote: "Launch on Friday." }] },
  };
}

test("competitive analysis validation accepts only exact evidence quotes", () => {
  const sources = { body: email.bodyText!, note: "Persona is finance leaders.", comment: "Confirm timing." };
  const valid = competitiveOutput();
  assert.deepEqual(validateEmailAnalysisOutput(valid, sources), valid);
  assert.equal(validateEmailAnalysisOutput({
    ...valid,
    evidenceObjects: [{ ...valid.evidenceObjects[0], supportingQuote: "launch on friday." }],
  }, sources), null);
  assert.equal(validateEmailAnalysisOutput({
    ...valid,
    knowledgeGraph: { ...valid.knowledgeGraph, edges: [{ ...valid.knowledgeGraph.edges[0], evidenceQuote: "not in evidence" }] },
  }, sources), null);
});

test("competitive extraction is split into two layers, each reserving sufficient output and falling back immediately on timeout", () => {
  const sources = { body: "Evidence", note: "", comment: "" };
  const part1 = buildEmailAnalysisPart1TaskOptions();
  const part2 = buildEmailAnalysisPart2TaskOptions(sources);
  for (const options of [part1, part2]) {
    assert.equal(options.qualityTier, "high");
    assert.equal(options.maxLatencyMs, 240_000);
    assert.equal(options.retryPolicyOverride.maxTotalAttempts, 2);
    assert.equal(options.retryPolicyOverride.maxAttemptsPerModel, 1);
    assert.equal(options.retryPolicyOverride.preferFallbackOnTimeout, true);
  }
  assert.equal(part1.expectedOutputTokens, 4_000);
  assert.equal(part2.expectedOutputTokens, 8_000);
});

test("raw HTML evidence and semantic sections remain independent", async () => {
  const artifacts = extractHtmlEvidence(
    '<a href="https://acme.test/launch?utm_campaign=alpha">See Alpha</a><img src="https://acme.test/hero.png" alt="Alpha hero">',
    "Visit https://acme.test/pricing?gclid=123",
  );
  assert.deepEqual(artifacts.links.map((link) => [link.label, link.trackedParameters]), [
    ["See Alpha", ["utm_campaign"]],
    [null, ["gclid"]],
  ]);
  assert.deepEqual(artifacts.images, [{ src: "https://acme.test/hero.png", alt: "Alpha hero" }]);
  const segments = await buildEmailSemanticSegments(email.bodyText!, competitiveOutput());
  assert.ok(segments.some((segment) => segment.section === "entire_email"));
  assert.ok(segments.some((segment) => segment.section === "executive_summary"));
  assert.ok(segments.some((segment) => segment.section === "products"));
  assert.ok(segments.every((segment) => /^[0-9a-f]{64}$/.test(segment.contentHash)));
});

test("chat suggestions require an exact supporting email quote", () => {
  assert.deepEqual(validateEmailChatOutput({
    answer: "The launch is Friday.",
    suggestedCommentText: "Confirm the launch owner.",
    supportingQuote: "Launch on Friday.",
  }, email.bodyText!), {
    answer: "The launch is Friday.",
    suggestedCommentText: "Confirm the launch owner.",
    supportingQuote: "Launch on Friday.",
    suggestedPatternType: null,
    suggestedPatternInstruction: null,
  });
  assert.equal(validateEmailChatOutput({
    answer: "The launch is Friday.",
    suggestedCommentText: "Confirm the launch owner.",
    supportingQuote: "launch on friday.",
  }, email.bodyText!), null);
  assert.ok(validateEmailChatOutput({ answer: "Not present.", suggestedCommentText: null, supportingQuote: null }, email.bodyText!));
});

test("chat can suggest remembering a sender pattern, always paired with an instruction", () => {
  const suggested = validateEmailChatOutput({
    answer: "Noted - I'll remember that.",
    suggestedCommentText: null,
    supportingQuote: null,
    suggestedPatternType: "not_company",
    suggestedPatternInstruction: "sara.punker@ctrlprint.se is not really from CtrlPrint; verify via in-body signals instead.",
  }, email.bodyText!);
  assert.equal(suggested?.suggestedPatternType, "not_company");
  assert.ok(suggested?.suggestedPatternInstruction);
  assert.equal(validateEmailChatOutput({
    answer: "Noted.",
    suggestedCommentText: null,
    supportingQuote: null,
    suggestedPatternType: "not_company",
    suggestedPatternInstruction: null,
  }, email.bodyText!), null);
});


test("comment and note review writes are validated and idempotent", async () => {
  const comments: EmailIntakeBodyComment[] = [];
  const notes: EmailIntakeNoteEntry[] = [];
  const feedbackEvents: Array<{ eventType: string; targetRef: string | null | undefined }> = [];
  const repository: EmailReviewRepository = {
    async getEmail(candidateId) { return candidateId === email.id ? email : null; },
    async listBodyComments() { return comments; },
    async recordFeedbackEvent(input) {
      feedbackEvents.push({ eventType: input.eventType, targetRef: input.targetRef });
    },
    async insertBodyComment(input) {
      const comment = {
        id: `comment-${comments.length + 1}`,
        quotedText: input.quotedText,
        startOffset: input.startOffset,
        endOffset: input.endOffset,
        commentText: input.commentText,
        isHidden: true,
        createdAt: "2026-08-05T10:00:00.000Z",
        updatedAt: "2026-08-05T10:00:00.000Z",
      };
      comments.push(comment);
      return comment;
    },
    async updateBodyComment(_emailId, commentId, changes) {
      const comment = comments.find((item) => item.id === commentId);
      if (!comment) return false;
      if (changes.commentText != null) comment.commentText = changes.commentText;
      if (changes.isHidden != null) comment.isHidden = changes.isHidden;
      if (changes.deleted) comments.splice(comments.indexOf(comment), 1);
      return true;
    },
    async listNoteEntries() { return notes; },
    async insertNoteSupplement(_emailId, noteText) {
      const note = { id: `note-${notes.length + 1}`, noteText, source: "user_supplement", createdAt: "2026-08-05T10:00:00.000Z" };
      notes.push(note);
      return note;
    },
  };
  const payload = { quotedText: "Alpha beta", startOffset: 0, endOffset: 10, commentText: "Useful signal" };
  const first = await createEmailBodyComment(repository, email.id, payload);
  const duplicate = await createEmailBodyComment(repository, email.id, payload);
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(comments.length, 1);
  // The duplicate must not produce a second labelled example.
  assert.deepEqual(feedbackEvents, [{ eventType: "analysis_comment", targetRef: "body_comment" }]);

  await updateEmailBodyComment(repository, email.id, comments[0]!.id, { action: "show" });
  assert.equal(comments[0]!.isHidden, false);
  await updateEmailBodyComment(repository, email.id, comments[0]!.id, { action: "edit", commentText: "Updated" });
  assert.equal(comments[0]!.commentText, "Updated");
  await updateEmailBodyComment(repository, email.id, comments[0]!.id, { action: "hide" });
  assert.equal(comments[0]!.isHidden, true);
  await updateEmailBodyComment(repository, email.id, comments[0]!.id, { action: "delete" });
  assert.equal(comments.length, 0);

  const note = await createEmailNoteSupplement(repository, email.id, { noteText: "Finance persona context" });
  const noteDuplicate = await createEmailNoteSupplement(repository, email.id, { noteText: "Finance persona context" });
  assert.equal(note.duplicate, false);
  assert.equal(noteDuplicate.duplicate, true);
  assert.equal(notes.length, 1);

  await assert.rejects(
    createEmailBodyComment(repository, email.id, { ...payload, quotedText: "Wrong quote" }),
    (error: unknown) => error instanceof EmailReviewError && error.status === 409,
  );
});

test("analysis versions form a supersedes chain and unresolved attempts preserve completed output", async () => {
  const stored: Array<Record<string, unknown>> = [];
  const full = competitiveOutput();
  // regenerateEmailAnalysis now runs two sequential calls per attempt (layer 1: brief/raw/business,
  // layer 2: evidence/narrative/graph). The first analysis run succeeds on both layers; the second
  // fails outright on layer 1, so only one output is consumed for it.
  const outputs: Array<{ status: "completed" | "failed"; output?: Record<string, unknown> }> = [
    { status: "completed", output: { executiveBrief: full.executiveBrief, rawExtraction: full.rawExtraction, businessInterpretation: full.businessInterpretation } as unknown as Record<string, unknown> },
    { status: "completed", output: { evidenceObjects: full.evidenceObjects, narrative: full.narrative, knowledgeGraph: full.knowledgeGraph } as unknown as Record<string, unknown> },
    { status: "failed" },
  ];
  const repository = {
    async getEmail() { return email; },
    async listNoteEntries() { return []; },
    async listBodyComments() { return []; },
    async listAnalyses() {
      return [...stored].reverse().map((item): EmailIntakeAnalysis => ({
        id: String(item.id),
        version: Number(item.version),
        status: item.status as "completed" | "unresolved",
        output: item.status === "completed" ? item.output as EmailIntakeAnalysis["output"] : null,
        confidence: Number(item.confidence),
        unresolvedReason: item.unresolvedReason == null ? null : String(item.unresolvedReason),
        supersedesId: item.supersedesId == null ? null : String(item.supersedesId),
        generatedAt: String(item.generatedAt),
      }));
    },
    async nextAnalysisVersion() { return stored.length + 1; },
    async insertAnalysis(input: Record<string, unknown>) {
      const id = `analysis-${input.version}`;
      stored.push({ ...input, id });
      return id;
    },
  };
  let run = 0;
  const router = {
    async execute(request: { taskId: string; moduleId: string }) {
      const next = outputs[run++]!;
      return {
        taskId: request.taskId,
        moduleId: request.moduleId,
        status: next.status,
        output: next.output,
        attempts: [],
        validation: { passed: next.status === "completed", checks: [] },
        routing: { policyVersion: "test", reasonCode: "test", explanation: "test" },
        usage: { latencyMs: 1 },
        unresolvedReason: next.status === "failed" ? "Provider unavailable" : undefined,
      };
    },
  } as unknown as AiReasoningRouter;

  await regenerateEmailAnalysis(email.id, { repository: repository as never, router, id: () => `task-${run}` });
  await regenerateEmailAnalysis(email.id, { repository: repository as never, router, id: () => `task-${run}` });
  assert.equal(stored[0]!.version, 1);
  assert.equal(stored[0]!.supersedesId, null);
  assert.equal(stored[1]!.version, 2);
  assert.equal(stored[1]!.status, "unresolved");
  assert.equal(stored[1]!.supersedesId, "analysis-1");
  const latestCompleted = [...stored].reverse().find((item) => item.status === "completed");
  assert.equal((latestCompleted!.output as EmailIntakeAnalysisOutput).executiveBrief.whatHappened, "A product launch was announced.");
});

test("migration enforces soft delete, tenant consistency, grants, and artefact previews remain click-only", async () => {
  const baseMigration = await readFile("supabase/migrations/20260805100000_email_intake_review_intelligence.sql", "utf8");
  const securityMigration = await readFile("supabase/migrations/20260805101000_email_intake_review_intelligence_security.sql", "utf8");
  const component = await readFile("components/email-intake-review-tools.tsx", "utf8");
  assert.match(baseMigration, /deleted_at timestamptz/);
  assert.match(securityMigration, /enforce_ei_review_intelligence_tenant/);
  assert.match(securityMigration, /grant select, insert, update on table public\.ei_email_body_comments to authenticated/);
  assert.match(component, /onClick=\{\(\) => void loadArtifactPreview\(artifactView\)\}/);
  assert.match(component, /previews\/record_png\/signed-link/);
  assert.match(component, /raw-preview\/signed-link/);
  assert.doesNotMatch(component, /useEffect\([^)]*loadArtifactPreview/);
});

test("release notes publish factual readiness work without operational details", async () => {
  const page = await readFile("app/email-intake/release-notes/page.tsx", "utf8");
  for (const expected of [
    "Private AI approval and controlled enablement",
    "Data lifecycle",
    "Access and release assurance",
    "Integration operations",
    "Backup and recovery",
    "Configuration and product acceptance",
  ]) {
    assert.match(page, new RegExp(expected));
  }
  for (const operationalDetail of [
    "OPENAI_CONFIDENTIAL_DATA_APPROVED",
    "ANTHROPIC_API_KEY",
    "POSTMARK_WEBHOOK_SECRET",
    "CONFIDENTIAL_DATA_PROVIDER_NOT_APPROVED",
    "zero_data_retention",
    "query-string",
  ]) {
    assert.doesNotMatch(page, new RegExp(operationalDetail));
  }
});
