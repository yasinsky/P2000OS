import { NextResponse } from "next/server";
import { authorizeUrl } from "../../../../../../lib/slack/client";
import { callbackUrl, slackSettingsContext } from "../../../../../../lib/slack/settings";
import { deleteInstallation, getInstallation } from "../../../../../../lib/slack/store";
import { signState } from "../../../../../../lib/slack/verify";

export const dynamic = "force-dynamic";

const back = (baseUrl: string, result: string) => NextResponse.redirect(`${baseUrl.replace(/\/$/, "")}/settings?tab=slack&slack=${result}`, 302);

// GET: send the signed-in person to Slack to add the PMM OS app to their Slack workspace.
export async function GET() {
  const { config, email } = slackSettingsContext();
  if (!config) return NextResponse.json({ error: "Slack is not set up on the server yet." }, { status: 503 });
  if (!email) return back(config.baseUrl, "signin");
  const state = await signState(config.masterKey, email);
  return NextResponse.redirect(authorizeUrl(config.clientId, callbackUrl(config.baseUrl), state), 302);
}

// DELETE ?team=T…: forget a Slack workspace and every account linked through it. Only the person who
// connected it, or the admin, may do this.
export async function DELETE(request: Request) {
  const { adminDb, email, isAdmin } = slackSettingsContext();
  const teamId = new URL(request.url).searchParams.get("team") ?? "";
  const installation = teamId ? await getInstallation(adminDb, teamId) : null;
  if (!installation) return NextResponse.json({ error: "This Slack workspace is not connected." }, { status: 404 });
  if (!isAdmin && (!email || installation.installedByEmail !== email)) {
    return NextResponse.json({ error: "Only the person who connected this Slack workspace, or the admin, can disconnect it." }, { status: 403 });
  }
  await deleteInstallation(adminDb, teamId);
  return NextResponse.json({ teamId });
}
