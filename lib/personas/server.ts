import { workspaceDb } from "../workspace/server";
import { PersonaRepository } from "./repository";
export function getPersonaRepository() { return new PersonaRepository(workspaceDb()); }
