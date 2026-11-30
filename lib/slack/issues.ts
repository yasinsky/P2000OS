import { CI_PIPELINE_VERSION } from "../competitive-intelligence/types";

/**
 * A Slack intake that failed for a reason the person cannot fix by themselves is written to the Issue Center
 * (category "Slack intake"). A person's own mistake, such as an unsupported file type, is only answered in the thread.
 * One record per stage and code; repeats raise its occurrence count.
 */

export type SlackIssueStage = "file_download" | "file_conversion" | "link_capture" | "confirm" | "timeout" | "unexpected";

export interface SlackIssue {
  stage: SlackIssueStage;
  /** Short stable code shown as the badge in the Issue Center. */
  code: string;
  /** What did not complete, in words for the admin. Never contains file contents. */
  failedWork: string;
  /** The file name or the link host. Not the full URL: it can carry tokens. */
  subject?: string | null;
  /** Retry advice shown to the admin. */
  retryability?: string;
}

export interface IssueRecorder {
  recordIssue(issue: SlackIssue, teamId: string): Promise<void>;
}

/** Writes the issue through the Competitive Intelligence repository of the current workspace. */
export async function recordSlackIssue(issue: SlackIssue, teamId: string): Promise<void> {
  const { getCiRepository } = await import("../competitive-intelligence/repository");
  const at = new Date().toISOString();
  await getCiRepository().recordOperationalIssue({
    id: crypto.randomUUID(),
    eventId: crypto.randomUUID(),
    fingerprint: `slack|${issue.stage}|${issue.code}`,
    issueType: "slack",
    companyId: null,
    stage: issue.stage,
    safeErrorCode: issue.code,
    preservedWork: "Nothing was added to the Dataset. The person was told in Slack.",
    failedWork: issue.failedWork,
    retryability: issue.retryability ?? "The person can send the file or link again.",
    primaryAction: "Open Slack settings",
    primaryActionRoute: "/settings?tab=slack",
    alternativeActions: [{ label: "Add it in Dataset Files", route: "/dataset?tab=files" }],
    canonicalUrl: null,
    safeDetails: { slack_team: teamId, ...(issue.subject ? { subject: issue.subject.slice(0, 200) } : {}) },
    pipelineVersion: CI_PIPELINE_VERSION,
    occurredAt: at,
  });
}

/** Recording must never break the reply to the person. */
export async function reportIssue(recorder: IssueRecorder, issue: SlackIssue, teamId: string): Promise<void> {
  try {
    await recorder.recordIssue(issue, teamId);
  } catch (error) {
    console.error("slack_issue_record_failed", error instanceof Error ? error.message : "error");
  }
}
