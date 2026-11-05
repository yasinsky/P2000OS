import { NextResponse } from "next/server";
import { credentialGuide, type CredentialProvider } from "../../../../../lib/credentials/catalog";
import {
  CredentialInputError, deleteCredential, listCredentials, normaliseKey, saveCredential, setCredentialStatus,
} from "../../../../../lib/credentials/store";
import { verifyKey } from "../../../../../lib/credentials/verify";
import { clearWorkspaceKeys } from "../../../../../lib/credentials/runtime";
import { currentWorkspace, runtimeEnv } from "../../../../../lib/workspace/server";

export const dynamic = "force-dynamic";

function masterKey() {
  const value = runtimeEnv().CREDENTIALS_MASTER_KEY;
  return typeof value === "string" && value.trim().length >= 32 ? value : null;
}

/** Which keys this workspace has connected. Never returns a key, only the last four characters. */
export async function GET() {
  return NextResponse.json({ credentials: await listCredentials(currentWorkspace().db), storageReady: masterKey() !== null });
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null) as { provider?: unknown; key?: unknown } | null;
  const provider = typeof body?.provider === "string" ? body.provider : "";
  const key = normaliseKey(body?.key);
  const secret = masterKey();
  if (!secret) return NextResponse.json({ error: "Key storage is not set up on the server yet (CREDENTIALS_MASTER_KEY)." }, { status: 503 });
  const workspace = currentWorkspace();
  try {
    await saveCredential(workspace.db, secret, workspace.id, provider, key);
  } catch (error) {
    if (error instanceof CredentialInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  clearWorkspaceKeys(workspace.id);
  const result = await verifyKey(provider as CredentialProvider, key);
  if (result !== "unreachable") await setCredentialStatus(workspace.db, provider, result);
  return NextResponse.json({ provider, status: result === "unreachable" ? "unchecked" : result, last4: key.slice(-4) });
}

export async function DELETE(request: Request) {
  const provider = new URL(request.url).searchParams.get("provider") ?? "";
  if (!credentialGuide(provider)) return NextResponse.json({ error: "Unknown provider." }, { status: 400 });
  await deleteCredential(currentWorkspace().db, provider);
  clearWorkspaceKeys(currentWorkspace().id);
  return NextResponse.json({ provider });
}
