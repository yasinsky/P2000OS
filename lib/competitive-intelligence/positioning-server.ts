import { perWorkspace } from "../workspace/server";
import { getPositioningRepository } from "./positioning-repository";
import { PositioningService } from "./positioning-service";
import { getCiRepository } from "./repository";

const serviceCache = new Map<string, PositioningService>();

export function getPositioningService() {
  return perWorkspace(serviceCache, () => new PositioningService({ repository: getCiRepository(), positioning: getPositioningRepository() }));
}
