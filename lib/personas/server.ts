import { env } from "cloudflare:workers";
import { PersonaRepository } from "./repository";
export function getPersonaRepository() { return new PersonaRepository(env.DB); }
