import { currentWorkspace, runtimeEnv } from "../workspace/server";
import { slackConfig, type SlackEnv } from "./handler";
import { listLinks, peekLinkCode, type PendingLink, type SlackLinkView } from "./store";

/** What the Settings routes and page need: the Slack configuration, the admin database and who is signed in. */
export function slackSettingsContext() {
  const env = runtimeEnv() as SlackEnv;
  const workspace = currentWorkspace();
  return { config: slackConfig(env), adminDb: env.DB, email: workspace.email, isAdmin: workspace.role === "admin" };
}

export const callbackUrl = (baseUrl: string) => `${baseUrl.replace(/\/$/, "")}/api/v1/settings/slack/callback`;

export interface SlackSettingsView {
  /** False until the Slack app's secrets are set on the server. */
  configured: boolean;
  /** False for a request with no signed-in person (local development). */
  signedIn: boolean;
  isAdmin: boolean;
  email: string | null;
  links: SlackLinkView[];
  /** Set when the page was opened from the bot's "Link my account" button and the code is still valid. */
  pending: (PendingLink & { code: string }) | null;
  linkExpired: boolean;
  unavailable: boolean;
}

export async function loadSlackSettings(linkCode: string | undefined): Promise<SlackSettingsView> {
  const { config, adminDb, email, isAdmin } = slackSettingsContext();
  const view: SlackSettingsView = { configured: config !== null, signedIn: email !== null, isAdmin, email, links: [], pending: null, linkExpired: false, unavailable: false };
  if (!email) return view;
  try {
    view.links = await listLinks(adminDb, email);
    if (linkCode) {
      const pending = await peekLinkCode(adminDb, linkCode);
      view.pending = pending ? { ...pending, code: linkCode } : null;
      view.linkExpired = !pending;
    }
  } catch {
    // Migration 0045 not applied yet, or the database is unreachable: say so instead of showing "not connected".
    view.unavailable = true;
  }
  return view;
}
