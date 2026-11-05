import { ADMIN_WORKSPACE_ID, bindingNameFor, DEFAULT_POOLED_CAP_USD, type WorkspaceEnv } from "../workspace/context";

export class UserInputError extends Error {}

export interface ManagedUser {
  email: string;
  role: "admin" | "member";
  workspaceId: string;
  displayName: string | null;
  createdAt: string;
  disabledAt: string | null;
  pooledCapUsd: number;
  /** Whether the Worker has a D1 binding for this workspace (members only). */
  databaseBound: boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WORKSPACE_ID = /^[a-z][a-z0-9]{1,23}$/;
const MAX_CAP_USD = 1000;

export function normaliseEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 254) throw new UserInputError("Enter a valid email address.");
  return email;
}

export function normaliseWorkspaceId(value: unknown) {
  const id = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!WORKSPACE_ID.test(id)) throw new UserInputError("The workspace name must be 2-24 lowercase letters or digits, starting with a letter.");
  if (id === ADMIN_WORKSPACE_ID) throw new UserInputError('"admin" is the admin workspace; pick another name.');
  return id;
}

export function normaliseCap(value: unknown) {
  const cap = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(cap) || cap < 0 || cap > MAX_CAP_USD) throw new UserInputError(`The monthly allowance must be between 0 and ${MAX_CAP_USD} USD.`);
  return Math.round(cap * 100) / 100;
}

export function isDatabaseBound(env: WorkspaceEnv, workspaceId: string) {
  const db = env[bindingNameFor(workspaceId)] as D1Database | undefined;
  return Boolean(db && typeof db.prepare === "function");
}

interface Row { email: string; role: string; workspaceId: string; displayName: string | null; createdAt: string; disabledAt: string | null; pooledCapUsd: number | null }

export async function listUsers(adminDb: D1Database, env: WorkspaceEnv): Promise<ManagedUser[]> {
  const { results } = await adminDb.prepare(
    "SELECT email, role, workspace_id AS workspaceId, display_name AS displayName, created_at AS createdAt, disabled_at AS disabledAt, pooled_cap_usd AS pooledCapUsd FROM app_users ORDER BY role, created_at",
  ).all<Row>();
  return (results ?? []).map((row) => ({
    email: row.email,
    role: row.role === "admin" ? "admin" : "member",
    workspaceId: row.workspaceId,
    displayName: row.displayName,
    createdAt: row.createdAt,
    disabledAt: row.disabledAt,
    pooledCapUsd: Number.isFinite(Number(row.pooledCapUsd)) ? Number(row.pooledCapUsd) : DEFAULT_POOLED_CAP_USD,
    databaseBound: row.role === "admin" ? true : isDatabaseBound(env, row.workspaceId),
  }));
}

/**
 * Adds a member. Refuses a workspace whose database is not bound yet, because that person could
 * not sign in. When the table is still empty the caller (an admin by legacy rule) is registered
 * as admin first, so adding the first member does not lock them out.
 */
export async function addMember(
  adminDb: D1Database, env: WorkspaceEnv,
  input: { email: unknown; workspaceId: unknown; displayName?: unknown; pooledCapUsd?: unknown },
  adminEmail: string | null, now = new Date(),
) {
  const email = normaliseEmail(input.email);
  const workspaceId = normaliseWorkspaceId(input.workspaceId);
  const cap = input.pooledCapUsd === undefined ? DEFAULT_POOLED_CAP_USD : normaliseCap(input.pooledCapUsd);
  const displayName = typeof input.displayName === "string" && input.displayName.trim() ? input.displayName.trim().slice(0, 80) : null;
  if (!isDatabaseBound(env, workspaceId)) {
    throw new UserInputError(`No database is bound as ${bindingNameFor(workspaceId)} yet. Create it and add the binding first.`);
  }
  const existing = await adminDb.prepare("SELECT role FROM app_users WHERE email = ?").bind(email).first<{ role: string }>();
  if (existing) throw new UserInputError("This person is already registered.");
  const createdAt = now.toISOString();
  const statements = [];
  const anyone = await adminDb.prepare("SELECT 1 AS present FROM app_users LIMIT 1").first();
  if (!anyone && adminEmail && adminEmail !== email) {
    statements.push(adminDb.prepare(
      "INSERT INTO app_users (email, role, workspace_id, created_at) VALUES (?, 'admin', ?, ?)",
    ).bind(adminEmail, ADMIN_WORKSPACE_ID, createdAt));
  }
  statements.push(adminDb.prepare(
    "INSERT INTO app_users (email, role, workspace_id, display_name, created_at, pooled_cap_usd) VALUES (?, 'member', ?, ?, ?, ?)",
  ).bind(email, workspaceId, displayName, createdAt, cap));
  await adminDb.batch(statements);
  return { email, workspaceId };
}

/** Changes a member: pause or resume access, or set the monthly allowance on the shared keys. Admins cannot be changed here. */
export async function updateMember(
  adminDb: D1Database,
  input: { email: unknown; disabled?: unknown; pooledCapUsd?: unknown },
  now = new Date(),
) {
  const email = normaliseEmail(input.email);
  const row = await adminDb.prepare("SELECT role FROM app_users WHERE email = ?").bind(email).first<{ role: string }>();
  if (!row) throw new UserInputError("Unknown user.");
  if (row.role !== "member") throw new UserInputError("Admins are managed outside this page.");
  if (typeof input.disabled === "boolean") {
    await adminDb.prepare("UPDATE app_users SET disabled_at = ? WHERE email = ?").bind(input.disabled ? now.toISOString() : null, email).run();
  }
  if (input.pooledCapUsd !== undefined) {
    await adminDb.prepare("UPDATE app_users SET pooled_cap_usd = ? WHERE email = ?").bind(normaliseCap(input.pooledCapUsd), email).run();
  }
  return { email };
}
