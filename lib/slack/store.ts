import { decryptSecret, encryptSecret } from "../credentials/crypto";
import type { FileDraft } from "../dataset-files";
import { randomToken, sha256Hex } from "./verify";

/**
 * Storage for the Slack connector. Installations, user links, link codes and the event ledger are
 * kept in the admin database (`adminDb`), because they decide which workspace a Slack user reaches.
 * Drafts are kept in that workspace's own database.
 */

const LINK_CODE_TTL_MS = 15 * 60_000;
const EVENT_RETENTION_MS = 24 * 60 * 60_000;

export interface SlackInstallation { teamId: string; teamName: string | null; botUserId: string | null; installedByEmail: string }

export async function saveInstallation(
  adminDb: D1Database, masterKey: string,
  input: { teamId: string; teamName: string | null; botUserId: string | null; botToken: string; installedByEmail: string }, now = new Date(),
) {
  const sealed = await encryptSecret(masterKey, "slack", input.teamId, input.botToken);
  const at = now.toISOString();
  await adminDb.prepare(`
    INSERT INTO slack_installations (team_id, team_name, bot_user_id, ciphertext, iv, installed_by_email, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(team_id) DO UPDATE SET team_name = excluded.team_name, bot_user_id = excluded.bot_user_id,
      ciphertext = excluded.ciphertext, iv = excluded.iv, updated_at = excluded.updated_at
  `).bind(input.teamId, input.teamName, input.botUserId, sealed.ciphertext, sealed.iv, input.installedByEmail, at, at).run();
}

export async function getInstallation(adminDb: D1Database, teamId: string): Promise<SlackInstallation | null> {
  return adminDb.prepare(
    "SELECT team_id AS teamId, team_name AS teamName, bot_user_id AS botUserId, installed_by_email AS installedByEmail FROM slack_installations WHERE team_id = ?",
  ).bind(teamId).first<SlackInstallation>();
}

/** Decrypts the bot token. Server-side only. */
export async function readBotToken(adminDb: D1Database, masterKey: string, teamId: string): Promise<string | null> {
  const row = await adminDb.prepare("SELECT ciphertext, iv FROM slack_installations WHERE team_id = ?").bind(teamId).first<{ ciphertext: string; iv: string }>();
  return row ? decryptSecret(masterKey, "slack", teamId, row) : null;
}

/** Removes the team and everything that points at it. The app itself is removed from Slack by the person. */
export async function deleteInstallation(adminDb: D1Database, teamId: string) {
  await adminDb.batch([
    adminDb.prepare("DELETE FROM slack_link_codes WHERE team_id = ?").bind(teamId),
    adminDb.prepare("DELETE FROM slack_user_links WHERE team_id = ?").bind(teamId),
    adminDb.prepare("DELETE FROM slack_installations WHERE team_id = ?").bind(teamId),
  ]);
}

export async function linkUser(adminDb: D1Database, teamId: string, slackUserId: string, email: string, now = new Date()) {
  await adminDb.prepare(`
    INSERT INTO slack_user_links (team_id, slack_user_id, email, linked_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(team_id, slack_user_id) DO UPDATE SET email = excluded.email, linked_at = excluded.linked_at
  `).bind(teamId, slackUserId, email.toLowerCase(), now.toISOString()).run();
}

export async function linkedEmail(adminDb: D1Database, teamId: string, slackUserId: string): Promise<string | null> {
  const row = await adminDb.prepare("SELECT email FROM slack_user_links WHERE team_id = ? AND slack_user_id = ?").bind(teamId, slackUserId).first<{ email: string }>();
  return row?.email ?? null;
}

export interface SlackLinkView { teamId: string; teamName: string | null; slackUserId: string; linkedAt: string; installedByEmail: string | null }

export async function listLinks(adminDb: D1Database, email: string): Promise<SlackLinkView[]> {
  const rows = await adminDb.prepare(`
    SELECT l.team_id AS teamId, i.team_name AS teamName, l.slack_user_id AS slackUserId, l.linked_at AS linkedAt, i.installed_by_email AS installedByEmail
    FROM slack_user_links l LEFT JOIN slack_installations i ON i.team_id = l.team_id
    WHERE l.email = ? ORDER BY l.linked_at
  `).bind(email.toLowerCase()).all<SlackLinkView>();
  return rows.results ?? [];
}

/** Only the person's own link can be removed. */
export async function unlinkUser(adminDb: D1Database, teamId: string, slackUserId: string, email: string) {
  await adminDb.prepare("DELETE FROM slack_user_links WHERE team_id = ? AND slack_user_id = ? AND email = ?").bind(teamId, slackUserId, email.toLowerCase()).run();
}

/** A short-lived code a Slack user opens while signed in to the app. Returns the code; only its hash is stored. */
export async function createLinkCode(adminDb: D1Database, teamId: string, slackUserId: string, now = new Date()) {
  const code = randomToken(24);
  await adminDb.batch([
    adminDb.prepare("DELETE FROM slack_link_codes WHERE (team_id = ? AND slack_user_id = ?) OR expires_at < ?").bind(teamId, slackUserId, now.toISOString()),
    adminDb.prepare("INSERT INTO slack_link_codes (code_hash, team_id, slack_user_id, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256Hex(code), teamId, slackUserId, new Date(now.getTime() + LINK_CODE_TTL_MS).toISOString()),
  ]);
  return code;
}

export interface PendingLink { teamId: string; teamName: string | null; slackUserId: string }

/** What a code would link, without using it up, so the person can see it before confirming. */
export async function peekLinkCode(adminDb: D1Database, code: string, now = new Date()): Promise<PendingLink | null> {
  if (!/^[0-9a-f]{48}$/.test(code)) return null;
  return adminDb.prepare(`
    SELECT c.team_id AS teamId, i.team_name AS teamName, c.slack_user_id AS slackUserId
    FROM slack_link_codes c LEFT JOIN slack_installations i ON i.team_id = c.team_id
    WHERE c.code_hash = ? AND c.expires_at >= ?
  `).bind(await sha256Hex(code), now.toISOString()).first<PendingLink>();
}

/** Uses the code once and links the Slack user to `email`. Null when the code is unknown, used or expired. */
export async function redeemLinkCode(adminDb: D1Database, code: string, email: string, now = new Date()): Promise<PendingLink | null> {
  const pending = await peekLinkCode(adminDb, code, now);
  if (!pending) return null;
  const removed = await adminDb.prepare("DELETE FROM slack_link_codes WHERE code_hash = ?").bind(await sha256Hex(code)).run();
  if (!removed.meta.changes) return null;
  await linkUser(adminDb, pending.teamId, pending.slackUserId, email, now);
  return pending;
}

/** True the first time an event id is seen; Slack's redeliveries return false. */
export async function claimEvent(adminDb: D1Database, eventId: string, now = new Date()): Promise<boolean> {
  const inserted = await adminDb.prepare("INSERT OR IGNORE INTO slack_events (event_id, received_at) VALUES (?, ?)").bind(eventId, now.toISOString()).run();
  if (inserted.meta.changes) {
    await adminDb.prepare("DELETE FROM slack_events WHERE received_at < ?").bind(new Date(now.getTime() - EVENT_RETENTION_MS).toISOString()).run();
  }
  return Boolean(inserted.meta.changes);
}

export type DraftState = "pending" | "confirming" | "added" | "dismissed";

export interface SlackDraft {
  id: string; teamId: string; channelId: string; slackUserId: string; messageTs: string | null;
  draft: FileDraft; state: DraftState; evidenceId: string | null;
}

interface DraftRow { id: string; teamId: string; channelId: string; slackUserId: string; messageTs: string | null; draftJson: string; state: string; evidenceId: string | null }

export async function createDraft(
  db: D1Database, input: { teamId: string; channelId: string; slackUserId: string; draft: FileDraft }, now = new Date(),
): Promise<string> {
  const id = crypto.randomUUID();
  const at = now.toISOString();
  await db.prepare(`
    INSERT INTO slack_intake_drafts (id, team_id, channel_id, slack_user_id, draft_json, state, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
  `).bind(id, input.teamId, input.channelId, input.slackUserId, JSON.stringify(input.draft), at, at).run();
  return id;
}

/** A draft is only ever read by the Slack user it was prepared for. */
export async function getDraft(db: D1Database, id: string, slackUserId: string): Promise<SlackDraft | null> {
  const row = await db.prepare(`
    SELECT id, team_id AS teamId, channel_id AS channelId, slack_user_id AS slackUserId, message_ts AS messageTs,
      draft_json AS draftJson, state, evidence_id AS evidenceId
    FROM slack_intake_drafts WHERE id = ? AND slack_user_id = ?
  `).bind(id, slackUserId).first<DraftRow>();
  if (!row) return null;
  const { draftJson, ...rest } = row;
  return { ...rest, state: row.state as DraftState, draft: JSON.parse(draftJson) as FileDraft };
}

export async function setDraftMessage(db: D1Database, id: string, messageTs: string) {
  await db.prepare("UPDATE slack_intake_drafts SET message_ts = ? WHERE id = ?").bind(messageTs, id).run();
}

export async function updateDraftContent(db: D1Database, id: string, draft: FileDraft, now = new Date()) {
  await db.prepare("UPDATE slack_intake_drafts SET draft_json = ?, updated_at = ? WHERE id = ? AND state = 'pending'").bind(JSON.stringify(draft), now.toISOString(), id).run();
}

/** Moves a draft between states only from the expected one, so two clicks cannot both add the file. */
export async function moveDraft(db: D1Database, id: string, from: DraftState, to: DraftState, evidenceId: string | null = null, now = new Date()): Promise<boolean> {
  const result = await db.prepare(
    "UPDATE slack_intake_drafts SET state = ?, evidence_id = COALESCE(?, evidence_id), updated_at = ? WHERE id = ? AND state = ?",
  ).bind(to, evidenceId, now.toISOString(), id, from).run();
  return Boolean(result.meta.changes);
}
