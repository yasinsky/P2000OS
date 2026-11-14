import type { Persona } from "./types";

// Human-face emoji only: a quick visual differentiator between named personas, never a claim about
// the people the persona stands for. The person can pick any of these.
export const AVATAR_FACES = [
  "👩‍💼", "👨‍💼", "🧑‍💼", "👩🏽‍💼", "👨🏿‍💼", "🧔", "👩‍🦰", "👨‍🦱", "👩🏻‍🦳", "👨🏼‍🦳",
  "🧑🏾‍🦱", "👩🏾‍💻", "👨🏻‍💻", "🧑‍💻", "👩‍🔬", "👨🏽‍🔬", "🧑‍🎨", "👩🏼‍🎨", "👨‍🏫", "👩🏿‍🏫",
  "🧕", "👳‍♂️", "👱‍♀️", "👱‍♂️", "👵", "👴", "🧑‍🦲", "👩‍🦱", "🧓", "👨🏾‍🦲",
] as const;

// The admin baseline predates avatars; these keep its named personas recognisable.
const BASELINE_FACES: Record<string, string> = {
  "cfo-martha": "👩‍💼",
  "head-accounting-max": "👨‍💼",
  "head-ir-steven": "🧔",
  "sustainability-lead": "👩‍🔬",
  "report-production-lead": "🧑‍🎨",
};

function hash(value: string) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function isAvatar(value: unknown): value is string {
  return typeof value === "string" && (AVATAR_FACES as readonly string[]).includes(value);
}

/** Six faces to choose from, stable for a given seed, skipping faces other personas already use. */
export function suggestAvatars(seed: string, taken: readonly string[] = [], count = 6): string[] {
  const free = AVATAR_FACES.filter((face) => !taken.includes(face));
  const pool = free.length >= count ? free : [...AVATAR_FACES];
  const start = hash(seed) % pool.length;
  // A step coprime with the pool size walks every face once and mixes genders and skin tones.
  const step = [7, 11, 13, 17].find((candidate) => pool.length % candidate !== 0) ?? 1;
  return Array.from({ length: Math.min(count, pool.length) }, (_, index) => pool[(start + index * step) % pool.length]);
}

/** The face shown for a persona: its chosen one, else a stable default. */
export function personaAvatar(persona: Pick<Persona, "id" | "title" | "avatar">): string {
  if (isAvatar(persona.avatar)) return persona.avatar;
  return BASELINE_FACES[persona.id] ?? AVATAR_FACES[hash(persona.id || persona.title) % AVATAR_FACES.length];
}
