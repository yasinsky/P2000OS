import { NextResponse } from "next/server";
import { addMember, listUsers, updateMember, UserInputError } from "../../../../../lib/users/store";
import { clearWorkspaceCache } from "../../../../../lib/workspace/context";
import { requireAdminWorkspace, runtimeEnv } from "../../../../../lib/workspace/server";

export const dynamic = "force-dynamic";

function adminOrRefuse() {
  try {
    return requireAdminWorkspace();
  } catch {
    return null;
  }
}

const forbidden = () => NextResponse.json({ error: "Only the admin can manage users." }, { status: 403 });

export async function GET() {
  const admin = adminOrRefuse();
  if (!admin) return forbidden();
  return NextResponse.json({ users: await listUsers(admin.db, runtimeEnv()) });
}

export async function POST(request: Request) {
  const admin = adminOrRefuse();
  if (!admin) return forbidden();
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  try {
    const added = await addMember(admin.db, runtimeEnv(), { email: body?.email, workspaceId: body?.workspaceId, displayName: body?.displayName, pooledCapUsd: body?.pooledCapUsd }, admin.email);
    clearWorkspaceCache();
    return NextResponse.json(added, { status: 201 });
  } catch (error) {
    if (error instanceof UserInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

export async function PATCH(request: Request) {
  const admin = adminOrRefuse();
  if (!admin) return forbidden();
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  try {
    const updated = await updateMember(admin.db, { email: body?.email, disabled: body?.disabled, pooledCapUsd: body?.pooledCapUsd });
    clearWorkspaceCache();
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof UserInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
