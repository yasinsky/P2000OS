import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Workspaces: each person works in one D1 database (and an R2 prefix). The admin workspace is
 * the original `DB` binding; a member's workspace is the binding `DB_<ID>` (for example
 * `DB_FRIEND`). Who maps to which workspace is `app_users` in the admin database.
 *
 * Kept free of `cloudflare:workers` so it can be tested; `./server` binds it to the runtime env.
 */

export type WorkspaceRole = "admin" | "member";

export interface WorkspaceBucket {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; size: number; httpMetadata?: { contentType?: string } } | null>;
  delete(key: string): Promise<void>;
}

export interface Workspace {
  id: string;
  role: WorkspaceRole;
  email: string | null;
  db: D1Database;
  files: WorkspaceBucket | null;
  /** Prepended to every R2 key so members never share objects with the admin. */
  filesPrefix: string;
  /** Monthly USD a member may spend through the shared keys; null for the admin (own budget applies). */
  pooledCapUsd: number | null;
}

export interface WorkspaceEnv {
  DB: D1Database;
  FILES?: WorkspaceBucket;
  /** Comma-separated emails that are always admins (bootstrap and recovery). */
  ADMIN_EMAILS?: string;
  [binding: string]: unknown;
}

export class WorkspaceAccessError extends Error {
  constructor(readonly status: 403 | 503, readonly code: string, message: string) {
    super(message);
    this.name = "WorkspaceAccessError";
  }
}

export const ADMIN_WORKSPACE_ID = "admin";
const WORKSPACE_ID_PATTERN = /^[a-z][a-z0-9]{1,23}$/;
const CACHE_TTL_MS = 60_000;
export const DEFAULT_POOLED_CAP_USD = 5;

interface UserRow {
  role: string;
  workspaceId: string;
  disabledAt: string | null;
  pooledCapUsd?: number | null;
}

const storage = new AsyncLocalStorage<Workspace>();

// Set by worker/index.ts, so server modules need no `cloudflare:workers` import (tests load them).
let runtimeEnvironment: WorkspaceEnv | undefined;
export function setRuntimeEnvironment(env: WorkspaceEnv) {
  runtimeEnvironment = env;
}
export function runtimeEnvironmentOrThrow(): WorkspaceEnv {
  if (!runtimeEnvironment) throw new Error("Workspace environment is not initialised.");
  return runtimeEnvironment;
}

export function runInWorkspace<T>(workspace: Workspace, fn: () => T): T {
  return storage.run(workspace, fn);
}

export function activeWorkspace(): Workspace | undefined {
  return storage.getStore();
}

/** One instance per workspace, for services that hold a database or a person's keys. */
export function workspaceScoped<T>(factory: (workspace: Workspace) => T, current: () => Workspace): () => T {
  const instances = new Map<string, T>();
  return () => {
    const workspace = current();
    let instance = instances.get(workspace.id);
    if (instance === undefined) {
      instance = factory(workspace);
      instances.set(workspace.id, instance);
    }
    return instance;
  };
}

export function bindingNameFor(workspaceId: string) {
  return `DB_${workspaceId.toUpperCase()}`;
}

export function adminWorkspace(env: WorkspaceEnv, email: string | null = null): Workspace {
  return { id: ADMIN_WORKSPACE_ID, role: "admin", email, db: env.DB, files: env.FILES ?? null, filesPrefix: "", pooledCapUsd: null };
}

function memberWorkspace(env: WorkspaceEnv, email: string | null, workspaceId: string, pooledCapUsd: number | null = DEFAULT_POOLED_CAP_USD): Workspace {
  if (!WORKSPACE_ID_PATTERN.test(workspaceId) || workspaceId === ADMIN_WORKSPACE_ID) {
    throw new WorkspaceAccessError(503, "WORKSPACE_INVALID", `Workspace id "${workspaceId}" is not valid.`);
  }
  const db = env[bindingNameFor(workspaceId)] as D1Database | undefined;
  if (!db || typeof db.prepare !== "function") {
    throw new WorkspaceAccessError(503, "WORKSPACE_UNAVAILABLE", `No database is bound for workspace "${workspaceId}".`);
  }
  return { id: workspaceId, role: "member", email, db, files: env.FILES ?? null, filesPrefix: `w/${workspaceId}/`, pooledCapUsd };
}

type Lookup = { kind: "legacy" } | { kind: "user"; row: UserRow } | { kind: "unknown" };

const lookups = new Map<string, { value: Lookup; expires: number }>();

export function clearWorkspaceCache() {
  lookups.clear();
}

function adminEmails(env: WorkspaceEnv) {
  return new Set((env.ADMIN_EMAILS ?? "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean));
}

function missingTable(error: unknown) {
  return error instanceof Error && /no such table/i.test(`${error.message} ${(error as { cause?: { message?: string } }).cause?.message ?? ""}`);
}

function missingColumn(error: unknown) {
  return error instanceof Error && /no such column/i.test(`${error.message} ${(error as { cause?: { message?: string } }).cause?.message ?? ""}`);
}

async function lookupUser(env: WorkspaceEnv, email: string, now: number): Promise<Lookup> {
  const cached = lookups.get(email);
  if (cached && cached.expires > now) return cached.value;
  let value: Lookup;
  try {
    let row: UserRow | null;
    try {
      row = await env.DB.prepare(
        "SELECT role, workspace_id AS workspaceId, disabled_at AS disabledAt, pooled_cap_usd AS pooledCapUsd FROM app_users WHERE email = ?",
      ).bind(email).first<UserRow>();
    } catch (error) {
      // Migration 0043 (the allowance column) may not be applied yet.
      if (!missingColumn(error)) throw error;
      row = await env.DB.prepare(
        "SELECT role, workspace_id AS workspaceId, disabled_at AS disabledAt FROM app_users WHERE email = ?",
      ).bind(email).first<UserRow>();
    }
    if (row) {
      value = { kind: "user", row };
    } else {
      const any = await env.DB.prepare("SELECT 1 AS present FROM app_users LIMIT 1").first();
      // No users registered yet: behave as before multi-user and treat every signed-in person as admin.
      value = any ? { kind: "unknown" } : { kind: "legacy" };
    }
  } catch (error) {
    // Only a missing table (migration 0041 not applied) keeps the single-user behaviour. Any other
    // failure refuses the request rather than letting everyone in as admin.
    if (!missingTable(error)) throw new WorkspaceAccessError(503, "USER_LOOKUP_FAILED", "Access could not be checked. Try again.");
    value = { kind: "legacy" };
  }
  lookups.set(email, { value, expires: now + CACHE_TTL_MS });
  return value;
}

/**
 * Maps a signed-in email to a workspace. Service principals and unauthenticated local requests
 * (no email) use the admin workspace, as they did before.
 */
export async function resolveWorkspace(env: WorkspaceEnv, email: string | null, now = Date.now()): Promise<Workspace> {
  const normalised = email?.trim().toLowerCase() || null;
  if (!normalised) return adminWorkspace(env);
  if (adminEmails(env).has(normalised)) return adminWorkspace(env, normalised);
  const found = await lookupUser(env, normalised, now);
  if (found.kind === "legacy") return adminWorkspace(env, normalised);
  if (found.kind === "unknown" || found.row.disabledAt) {
    throw new WorkspaceAccessError(403, "USER_NOT_REGISTERED", "This account has not been given access to the app.");
  }
  if (found.row.role === "admin") return adminWorkspace(env, normalised);
  const allowance = Number(found.row.pooledCapUsd);
  return memberWorkspace(env, normalised, found.row.workspaceId, Number.isFinite(allowance) && allowance >= 0 ? allowance : DEFAULT_POOLED_CAP_USD);
}

/** Email capture runs on the admin's mailbox and Postmark account, so members never reach it. */
export function isAdminOnlyPath(pathname: string) {
  return /^\/(api\/v1\/)?email-intake(\/|$)/.test(pathname);
}

/** Every workspace that background jobs should run for: the admin's, then each active member's. */
export async function listWorkspaces(env: WorkspaceEnv): Promise<Workspace[]> {
  const workspaces = [adminWorkspace(env)];
  let rows: { workspaceId: string }[] = [];
  try {
    rows = (await env.DB.prepare(
      "SELECT DISTINCT workspace_id AS workspaceId FROM app_users WHERE role = 'member' AND disabled_at IS NULL",
    ).all<{ workspaceId: string }>()).results ?? [];
  } catch {
    return workspaces;
  }
  for (const row of rows) {
    try {
      workspaces.push(memberWorkspace(env, null, row.workspaceId));
    } catch (error) {
      console.error("workspace_unavailable", row.workspaceId, error instanceof Error ? error.message : error);
    }
  }
  return workspaces;
}
