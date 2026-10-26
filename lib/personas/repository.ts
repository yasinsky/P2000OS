import { PersonaError } from "./knowledge";
import type { Persona, PersonaSource } from "./types";

// One aggregate write atomically saves the profile, provenance and review history.
// Revision comparison prevents two reviewers from overwriting one another.
export class PersonaRepository {
  constructor(private db: D1Database) {}
  async list({ includeArchived = false }: { includeArchived?: boolean } = {}): Promise<Persona[]> {
    const rows = await this.db.prepare("SELECT profile_json FROM persona_profiles ORDER BY created_at, id").all<{ profile_json: string }>();
    return rows.results.map((r) => JSON.parse(r.profile_json) as Persona).filter((persona) => includeArchived || !persona.archivedAt);
  }
  async get(id: string): Promise<Persona | null> {
    const row = await this.db.prepare("SELECT profile_json FROM persona_profiles WHERE id = ?").bind(id).first<{ profile_json: string }>();
    return row ? JSON.parse(row.profile_json) as Persona : null;
  }
  async create(persona: Persona) {
    await this.db.prepare("INSERT INTO persona_profiles (id, profile_json, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(persona.id, JSON.stringify(persona), persona.revision, persona.createdAt, persona.updatedAt).run();
    return persona;
  }
  async save(persona: Persona, revision: number) {
    if (persona.revision !== revision + 1) throw new PersonaError("Invalid profile revision.", 409);
    // Keep each row bounded; history is never silently truncated.
    if (new TextEncoder().encode(JSON.stringify(persona)).length > 750_000) throw new PersonaError("This profile’s history is full. Export it before adding more updates.", 413);
    const result = await this.db.prepare("UPDATE persona_profiles SET profile_json = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?")
      .bind(JSON.stringify(persona), persona.revision, persona.updatedAt, persona.id, revision).run();
    if (Number(result.meta.changes) !== 1) throw new PersonaError("Someone updated this persona. Reload to review the latest version.", 409);
    return persona;
  }
  async sources(): Promise<PersonaSource[]> {
    const rows = await this.db.prepare("SELECT document_json FROM persona_sources ORDER BY id").all<{ document_json: string }>();
    return rows.results.map((r) => JSON.parse(r.document_json) as PersonaSource);
  }
  async source(id: string): Promise<PersonaSource | null> {
    const row = await this.db.prepare("SELECT document_json FROM persona_sources WHERE id = ?").bind(id).first<{ document_json: string }>();
    return row ? JSON.parse(row.document_json) as PersonaSource : null;
  }
}
