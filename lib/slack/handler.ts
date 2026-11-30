import { loadWorkspaceKeys } from "../credentials/runtime";
import { WorkspaceAccessError, resolveWorkspace, runInWorkspace, type WorkspaceEnv } from "../workspace/context";
import { ACTIONS, EDIT_VIEW, escapeMrkdwn, linkPromptBlocks, readEditSubmission, textBlocks } from "./blocks";
import { slackClient, type Fetcher } from "./client";
import { HELP_TEXT, applyEdit, confirmDraft, datasetDeps, dismissDraft, openEdit, prepareFile, prepareLink, withDeadline, type IntakeContext, type IntakeDeps, type SlackFile } from "./intake";
import { reportIssue } from "./issues";
import { MAX_LINKS_PER_MESSAGE, extractUrls, hostLabel } from "./links";
import { claimEvent, createLinkCode, getDraft, linkedEmail, readBotToken } from "./store";
import { verifySlackSignature } from "./verify";

/**
 * Entry point for Slack's webhooks. These requests do not come through Cloudflare Access, so the
 * Worker hands them here before its sign-in check, and nothing is read from the body until Slack's
 * signature is verified. Slack wants an answer within three seconds: the work runs after the reply.
 */

export interface SlackEnv extends WorkspaceEnv {
  SLACK_SIGNING_SECRET?: string;
  SLACK_CLIENT_ID?: string;
  SLACK_CLIENT_SECRET?: string;
  CREDENTIALS_MASTER_KEY?: string;
  APP_BASE_URL?: string;
}

export interface SlackConfig { signingSecret: string; clientId: string; clientSecret: string; masterKey: string; baseUrl: string }

/** Null until every Slack secret and the key-storage secret are set. */
export function slackConfig(env: SlackEnv): SlackConfig | null {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const config = {
    signingSecret: text(env.SLACK_SIGNING_SECRET), clientId: text(env.SLACK_CLIENT_ID), clientSecret: text(env.SLACK_CLIENT_SECRET),
    masterKey: text(env.CREDENTIALS_MASTER_KEY), baseUrl: text(env.APP_BASE_URL) || "https://app.pmm.zone",
  };
  return config.signingSecret && config.clientId && config.clientSecret && config.masterKey.length >= 32 ? config : null;
}

const WEBHOOK_PATHS = new Set(["/api/slack/events", "/api/slack/interactions"]);
const MAX_BODY_CHARS = 1_000_000;
const MAX_FILES_PER_MESSAGE = 5;

export function isSlackWebhookPath(pathname: string) {
  return WEBHOOK_PATHS.has(pathname);
}

export interface SlackHandlerOptions { fetcher?: Fetcher; deps?: IntakeDeps; now?: () => number; deadlineMs?: number }

/** Cloudflare stops background work about 30 seconds after the reply; give up a little earlier so the person is told. */
const DEFAULT_DEADLINE_MS = 25_000;

const ack = () => new Response(null, { status: 200 });
const refuse = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function handleSlackWebhook(
  request: Request, env: SlackEnv, waitUntil: (promise: Promise<unknown>) => void, options: SlackHandlerOptions = {},
): Promise<Response> {
  if (request.method !== "POST") return refuse(405, "METHOD_NOT_ALLOWED");
  const config = slackConfig(env);
  if (!config) return refuse(503, "SLACK_NOT_CONFIGURED");
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_CHARS) return refuse(413, "BODY_TOO_LARGE");
  if (!(await verifySlackSignature(config.signingSecret, request.headers, rawBody, options.now?.() ?? Date.now()))) return refuse(401, "SLACK_SIGNATURE_REJECTED");

  const background = (work: () => Promise<void>) => waitUntil(work().catch((error) => {
    console.error("slack_webhook_failed", error instanceof Error ? error.message : "error");
  }));
  const run = (teamId: string, slackUserId: string, channelId: string, work: (context: IntakeContext) => Promise<void>) =>
    background(() => inWorkspace(env, config, options, { teamId, slackUserId, channelId }, work));

  try {
    if (new URL(request.url).pathname === "/api/slack/events") return await onEvent(JSON.parse(rawBody), env, run, options.deadlineMs ?? DEFAULT_DEADLINE_MS);
    return onInteraction(JSON.parse(new URLSearchParams(rawBody).get("payload") ?? "null"), run);
  } catch (error) {
    if (error instanceof SyntaxError) return refuse(400, "INVALID_PAYLOAD");
    throw error;
  }
}

type Run = (teamId: string, slackUserId: string, channelId: string, work: (context: IntakeContext) => Promise<void>) => void;

/** Finds the person behind a Slack user and runs `work` in their workspace, or tells them how to link. */
async function inWorkspace(
  env: SlackEnv, config: SlackConfig, options: SlackHandlerOptions,
  who: { teamId: string; slackUserId: string; channelId: string }, work: (context: IntakeContext) => Promise<void>,
) {
  const token = await readBotToken(env.DB, config.masterKey, who.teamId);
  if (!token) { console.warn("slack_team_not_installed", who.teamId); return; }
  const client = slackClient(token, options.fetcher);
  const email = await linkedEmail(env.DB, who.teamId, who.slackUserId);
  if (!email) {
    const code = await createLinkCode(env.DB, who.teamId, who.slackUserId);
    const url = `${config.baseUrl.replace(/\/$/, "")}/settings?tab=slack&link=${code}`;
    await client.postMessage(who.channelId, "Link your PMM OS account first.", linkPromptBlocks(url));
    return;
  }
  let workspace;
  try {
    workspace = await resolveWorkspace(env, email);
  } catch (error) {
    if (!(error instanceof WorkspaceAccessError)) throw error;
    const text = "Your PMM OS access is paused or not set up, so I cannot add files for you. Ask your PMM OS admin.";
    await client.postMessage(who.channelId, text, textBlocks(text));
    return;
  }
  await loadWorkspaceKeys(workspace, config.masterKey);
  await runInWorkspace(workspace, () => work({ ...who, client, db: workspace.db, baseUrl: config.baseUrl, deps: options.deps ?? datasetDeps() }));
}

interface MessageEvent { type?: string; channel_type?: string; subtype?: string; bot_id?: string; user?: string; channel?: string; ts?: string; files?: SlackFile[]; text?: string }

async function onEvent(payload: { type?: string; challenge?: string; team_id?: string; event_id?: string; event?: MessageEvent } | null, env: SlackEnv, run: Run, deadlineMs: number): Promise<Response> {
  if (payload?.type === "url_verification") return new Response(String(payload.challenge ?? ""), { headers: { "content-type": "text/plain" } });
  const event = payload?.event;
  const teamId = payload?.team_id;
  // Only a person's direct message to the bot, with or without files. Edits, joins and the bot's own messages are ignored.
  if (payload?.type !== "event_callback" || !event || event.type !== "message" || event.channel_type !== "im" || event.bot_id
    || (event.subtype && event.subtype !== "file_share") || !teamId || !event.user || !event.channel || !payload.event_id) return ack();
  if (!(await claimEvent(env.DB, payload.event_id))) return ack();

  const files = event.files ?? [];
  const links = extractUrls(event.text).slice(0, MAX_LINKS_PER_MESSAGE);
  run(teamId, event.user, event.channel, async (context) => {
    if (!files.length && !links.length) { await context.client.postMessage(context.channelId, HELP_TEXT, textBlocks(HELP_TEXT)); return; }
    const guarded = async (subject: string, work: () => Promise<void>) => {
      try {
        await withDeadline(work(), deadlineMs, async () => {
          await reportIssue(context.deps, { stage: "timeout", code: "INTAKE_TIMED_OUT", failedWork: "Reading a file or link sent in Slack took longer than the background limit and was stopped.", subject, retryability: "The person can send it again; a very large or slow page may need to be uploaded as a file." }, context.teamId);
          const text = `Reading *${escapeMrkdwn(subject)}* took too long and was stopped. Nothing was added; try sending it again, or upload it in Dataset Files.`;
          await context.client.postMessage(context.channelId, text, textBlocks(text), event.ts);
        });
      } catch (error) {
        console.error("slack_intake_prepare_failed", error instanceof Error ? error.message : "error");
        await reportIssue(context.deps, { stage: "unexpected", code: "INTAKE_FAILED", failedWork: "An unexpected error stopped a file or link sent in Slack from being read.", subject }, context.teamId);
        const text = "Something went wrong while reading that. Nothing was added; try sending it again.";
        await context.client.postMessage(context.channelId, text, textBlocks(text), event.ts);
      }
    };
    for (const file of files.slice(0, MAX_FILES_PER_MESSAGE)) await guarded(file.name ?? "file", () => prepareFile(file, context, event.ts));
    for (const url of links) await guarded(hostLabel(url), () => prepareLink(url, context, event.ts));
    if (files.length > MAX_FILES_PER_MESSAGE) {
      const text = `I read the first ${MAX_FILES_PER_MESSAGE} files. Send the rest in another message.`;
      await context.client.postMessage(context.channelId, text, textBlocks(text), event.ts);
    }
  });
  return ack();
}

interface Interaction {
  type?: string; trigger_id?: string;
  user?: { id?: string; team_id?: string }; team?: { id?: string };
  channel?: { id?: string }; container?: { channel_id?: string };
  actions?: { action_id?: string; value?: string }[];
  state?: { values?: unknown };
  view?: { callback_id?: string; private_metadata?: string; state?: { values?: unknown } };
}

function onInteraction(payload: Interaction | null, run: Run): Response {
  const teamId = payload?.team?.id ?? payload?.user?.team_id;
  const slackUserId = payload?.user?.id;
  if (!payload || !teamId || !slackUserId) return ack();

  if (payload.type === "view_submission" && payload.view?.callback_id === EDIT_VIEW) {
    const draftId = payload.view.private_metadata ?? "";
    const values = payload.view.state?.values;
    if (!readEditSubmission(values).title) return Response.json({ response_action: "errors", errors: { title: "Enter a title." } });
    // The dialog has no channel of its own; the draft remembers where its message is.
    run(teamId, slackUserId, "", async (context) => {
      const stored = await getDraft(context.db, draftId, slackUserId);
      if (stored) await applyEdit(draftId, values, { ...context, channelId: stored.channelId });
    });
    return ack();
  }

  const action = payload.actions?.[0];
  const channelId = payload.channel?.id ?? payload.container?.channel_id;
  if (payload.type !== "block_actions" || !action?.value || !channelId) return ack();
  const draftId = action.value;
  const values = payload.state?.values;
  if (action.action_id === ACTIONS.add) run(teamId, slackUserId, channelId, (context) => confirmDraft(draftId, values, context));
  else if (action.action_id === ACTIONS.dismiss) run(teamId, slackUserId, channelId, (context) => dismissDraft(draftId, context));
  else if (action.action_id === ACTIONS.edit && payload.trigger_id) {
    const triggerId = payload.trigger_id;
    run(teamId, slackUserId, channelId, (context) => openEdit(draftId, values, triggerId, context));
  }
  // Menu changes (company, labels) only need the acknowledgement; they are read when a button is pressed.
  return ack();
}
