import { NextResponse } from "next/server";
import { exchangeCode } from "../../../../../../lib/slack/client";
import { callbackUrl, slackSettingsContext } from "../../../../../../lib/slack/settings";
import { linkUser, saveInstallation } from "../../../../../../lib/slack/store";
import { readState } from "../../../../../../lib/slack/verify";

export const dynamic = "force-dynamic";

// GET: Slack returns here after "Add to Slack". The state must have been issued to the person who is
// signed in now; then the bot token is stored encrypted and that person's Slack user is linked.
export async function GET(request: Request) {
  const { config, adminDb, email } = slackSettingsContext();
  if (!config) return NextResponse.json({ error: "Slack is not set up on the server yet." }, { status: 503 });
  const back = (result: string) => NextResponse.redirect(`${config.baseUrl.replace(/\/$/, "")}/settings?tab=slack&slack=${result}`, 302);
  const params = new URL(request.url).searchParams;
  if (params.get("error")) return back("cancelled");
  const state = await readState(config.masterKey, params.get("state") ?? "");
  const code = params.get("code");
  if (!email || !state || state.email !== email || !code) return back("failed");
  try {
    const grant = await exchangeCode({ clientId: config.clientId, clientSecret: config.clientSecret, code, redirectUri: callbackUrl(config.baseUrl) });
    await saveInstallation(adminDb, config.masterKey, { teamId: grant.teamId, teamName: grant.teamName, botUserId: grant.botUserId, botToken: grant.botToken, installedByEmail: email });
    await linkUser(adminDb, grant.teamId, grant.slackUserId, email);
  } catch (error) {
    console.error("slack_install_failed", error instanceof Error ? error.message : "error");
    return back("failed");
  }
  return back("connected");
}
