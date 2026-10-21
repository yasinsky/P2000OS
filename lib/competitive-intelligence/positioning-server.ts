import { getPositioningRepository } from "./positioning-repository";
import { PositioningService } from "./positioning-service";
import { getCiRepository } from "./repository";

let service: PositioningService | undefined;

export function getPositioningService() {
  service ??= new PositioningService({ repository: getCiRepository(), positioning: getPositioningRepository() });
  return service;
}
