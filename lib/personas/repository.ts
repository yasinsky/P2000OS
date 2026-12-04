import { PersonaError } from "./knowledge";
import type { Persona, PersonaSource } from "./types";
import type { WizardDraft } from "./wizard";

// One aggregate write atomically saves the profile, provenance and review history.
// Revision comparison prevents two reviewers from overwriting one another.
export class PersonaRepository {
  /** `ready` runs before every read or write, for one-off workspace preparation. */
  constructor(private database: D1Database, private ready?: () => Promise<void>) {}
  private get db(): D1Database {
    const { database, ready } = this;
    if (!ready) return database;
    // Wrap only statement execution, so the preparation finishes before any persona query runs.
    return { ...database, prepare: (query: string) => gated(database.prepare(query), ready) } as D1Database;
  }
  async list({ includeArchived = false }: { includeArchived?: boolean } = {}): Promise<Persona[]> {
    const rows = await this.db.prepare("SELECT profile_json FROM persona_profiles ORDER BY created_at, id").all<{ profile_json: string }>();
    return rows.results.map((r) => JSON.parse(r.profile_json) as Persona).filter((persona) => includeArchived || !persona.archivedAt);
  }
  /** Only the personas whose stored profile contains this text, so a page that needs one source's proposals does not read every profile. */
  async listMentioning(text: string): Promise<Persona[]> {
    const rows = await this.db.prepare("SELECT profile_json FROM persona_profiles WHERE instr(profile_json, ?) > 0 ORDER BY created_at, id").bind(text).all<{ profile_json: string }>();
    return rows.results.map((r) => JSON.parse(r.profile_json) as Persona);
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
  /** Wizard uploads; a document belongs to one draft until its persona is published. */
  async saveSource(source: PersonaSource) {
    await this.db.prepare("INSERT INTO persona_sources (id, document_json) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET document_json = excluded.document_json")
      .bind(source.id, JSON.stringify(source)).run();
    return source;
  }
  async deleteSource(id: string) {
    await this.db.prepare("DELETE FROM persona_sources WHERE id = ?").bind(id).run();
  }
  async sourcesById(ids: string[]): Promise<PersonaSource[]> {
    const found = await Promise.all(ids.map((id) => this.source(id)));
    return found.filter((source): source is PersonaSource => Boolean(source));
  }
  async drafts(): Promise<WizardDraft[]> {
    const rows = await this.db.prepare("SELECT draft_json FROM persona_wizard_drafts ORDER BY updated_at DESC").all<{ draft_json: string }>();
    return rows.results.map((row) => JSON.parse(row.draft_json) as WizardDraft);
  }
  async draft(id: string): Promise<WizardDraft | null> {
    const row = await this.db.prepare("SELECT draft_json FROM persona_wizard_drafts WHERE id = ?").bind(id).first<{ draft_json: string }>();
    return row ? JSON.parse(row.draft_json) as WizardDraft : null;
  }
  async createDraft(draft: WizardDraft) {
    await this.db.prepare("INSERT INTO persona_wizard_drafts (id, draft_json, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(draft.id, JSON.stringify(draft), draft.revision, draft.createdAt, draft.updatedAt).run();
    return draft;
  }
  /** Same optimistic check as profiles: a draft open in two tabs cannot overwrite itself. */
  async saveDraft(draft: WizardDraft, revision: number) {
    const result = await this.db.prepare("UPDATE persona_wizard_drafts SET draft_json = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?")
      .bind(JSON.stringify(draft), draft.revision, draft.updatedAt, draft.id, revision).run();
    if (Number(result.meta.changes) !== 1) throw new PersonaError("This draft changed in another tab. Reload to continue.", 409);
    return draft;
  }
  async deleteDraft(id: string) {
    await this.db.prepare("DELETE FROM persona_wizard_drafts WHERE id = ?").bind(id).run();
  }
}

function gated(statement: D1PreparedStatement, ready: () => Promise<void>): D1PreparedStatement {
  const wrap = (target: D1PreparedStatement): D1PreparedStatement => ({
    ...target,
    bind: (...values: unknown[]) => wrap(target.bind(...values)),
    first: (async (...args: unknown[]) => { await ready(); return (target.first as (...a: unknown[]) => unknown)(...args); }) as D1PreparedStatement["first"],
    all: (async () => { await ready(); return target.all(); }) as D1PreparedStatement["all"],
    run: (async () => { await ready(); return target.run(); }) as D1PreparedStatement["run"],
  });
  return wrap(statement);
}
