import { perWorkspace, workspaceDb } from "../../workspace/server";
import { CiValidationError } from "../types";
import { D1DiscoveryRepository, DiscoveryTransitionError, type DiscoveryWorkstream } from "./repository";
import {
  DISCOVERY_LANES, DISCOVERY_ORIGINS, DISMISS_REASONS, type DiscoveryAction, type DiscoveryLane, type DiscoveryOrigin, type DismissReason,
} from "./lifecycle";

const cache = new Map<string, D1DiscoveryRepository>();

export function getDiscoveryRepository(): D1DiscoveryRepository {
  return perWorkspace(cache, () => new D1DiscoveryRepository(workspaceDb()));
}

/** Actions a person takes directly. The others are made by the lane runners and the intake pipeline. */
export const PERSON_ACTIONS: readonly DiscoveryAction[] = ["dismiss", "snooze", "reopen", "retry"];

export function parseLane(value: unknown): DiscoveryLane {
  if (typeof value === "string" && (DISCOVERY_LANES as readonly string[]).includes(value)) return value as DiscoveryLane;
  throw new CiValidationError("Choose a valid content lane.", "INVALID_LANE");
}

export function parseOrigin(value: unknown): DiscoveryOrigin {
  return typeof value === "string" && (DISCOVERY_ORIGINS as readonly string[]).includes(value) ? (value as DiscoveryOrigin) : "on_demand";
}

export function parseDismissReason(value: unknown): DismissReason {
  return typeof value === "string" && (DISMISS_REASONS as readonly string[]).includes(value) ? (value as DismissReason) : "excluded_by_user";
}

/** Applies a person's action, turning a refused move into a 409 the page can show. */
export async function applyPersonAction(id: string, action: unknown, input: { dismissedReason?: unknown }): Promise<DiscoveryWorkstream> {
  if (typeof action !== "string" || !PERSON_ACTIONS.includes(action as DiscoveryAction)) {
    throw new CiValidationError("This action is not available.", "UNKNOWN_ACTION");
  }
  try {
    const result = await getDiscoveryRepository().transition(id, action as DiscoveryAction, {
      now: new Date().toISOString(),
      ...(action === "dismiss" ? { dismissedReason: parseDismissReason(input.dismissedReason) } : {}),
      detail: { by: "user" },
    });
    // Leaving a workstream out closes its capture address, so mail sent to it later is no longer accepted.
    if (action === "dismiss" && result.intakeTagId) await (await import("./kit-wiring")).closeKitFor(result.id);
    return result;
  } catch (error) {
    if (error instanceof DiscoveryTransitionError) throw new CiValidationError(error.message, "TRANSITION_NOT_ALLOWED", 409);
    throw error;
  }
}
