import { NextResponse } from "next/server";
import { slackSettingsContext } from "../../../../../../lib/slack/settings";
import { redeemLinkCode, unlinkUser } from "../../../../../../lib/slack/store";

export const dynamic = "force-dynamic";

// POST { code }: link the Slack user behind a one-time code to the signed-in person. This is a POST the
// person presses, not something opening a link does, so nobody can be linked to a stranger's Slack user by a link alone.
export async function POST(request: Request) {
  const { adminDb, email } = slackSettingsContext();
  if (!email) return NextResponse.json({ error: "Sign in to link a Slack account." }, { status: 401 });
  const body = await request.json().catch(() => null) as { code?: unknown } | null;
  const linked = typeof body?.code === "string" ? await redeemLinkCode(adminDb, body.code, email) : null;
  if (!linked) return NextResponse.json({ error: "This link has expired or was already used. Message the bot in Slack to get a new one." }, { status: 410 });
  return NextResponse.json({ teamId: linked.teamId, slackUserId: linked.slackUserId });
}

// DELETE ?team=&user=: remove one of the signed-in person's own links.
export async function DELETE(request: Request) {
  const { adminDb, email } = slackSettingsContext();
  if (!email) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const params = new URL(request.url).searchParams;
  await unlinkUser(adminDb, params.get("team") ?? "", params.get("user") ?? "", email);
  return NextResponse.json({ ok: true });
}
