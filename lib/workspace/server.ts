import {
  activeWorkspace,
  adminWorkspace,
  runtimeEnvironmentOrThrow,
  workspaceScoped as scoped,
  type Workspace,
  type WorkspaceEnv,
} from "./context";

export { runInWorkspace, resolveWorkspace, listWorkspaces, WorkspaceAccessError } from "./context";
export type { Workspace } from "./context";

export function runtimeEnv(): WorkspaceEnv {
  return runtimeEnvironmentOrThrow();
}

/**
 * The workspace of the request being handled (set in worker/index.ts). Code running outside a
 * request, such as an unscoped job, falls back to the admin workspace.
 */
export function currentWorkspace(): Workspace {
  return activeWorkspace() ?? adminWorkspace(runtimeEnv());
}

/** The current workspace's database; use this instead of `env.DB`. */
export function workspaceDb(): D1Database {
  return currentWorkspace().db;
}

export function isAdmin() {
  return currentWorkspace().role === "admin";
}

/** Throws a 403-style error for pages and routes only the admin may use. */
export function requireAdminWorkspace(): Workspace {
  const workspace = currentWorkspace();
  if (workspace.role !== "admin") throw new Error("ADMIN_ONLY");
  return workspace;
}

/** Cache entry per workspace id: a service holding a database or keys must never be shared. */
/** `variant` rebuilds the entry when something it was built from (such as the keys) changes. */
export function perWorkspace<T>(cache: Map<string, T>, create: () => T, variant = ""): T {
  const id = variant ? `${currentWorkspace().id}#${variant}` : currentWorkspace().id;
  let value = cache.get(id);
  if (value === undefined) {
    value = create();
    cache.set(id, value);
  }
  return value;
}

export function workspaceScoped<T>(factory: (workspace: Workspace) => T) {
  return scoped(factory, currentWorkspace);
}
