import type {
  Candidate,
  EmailParticipant,
  ParsedForwardedEmail,
  ParseWarning,
} from "./forwarded-types.ts";

// This is the single shared implementation used by both the D1/manual-capture
// path and the Postmark processor. Keep MIME decoding out of this file: it
// intentionally receives already-extracted plain text only.
const boundaryPatterns = [
  { type: "gmail_forward", pattern: /^-{2,}\s*Forwarded message\s*-{2,}\s*$/im, confidence: 0.98 },
  { type: "apple_forward", pattern: /^Begin forwarded message:\s*$/im, confidence: 0.98 },
  { type: "outlook_original", pattern: /^-{2,}\s*Original Message\s*-{2,}\s*$/im, confidence: 0.98 },
  { type: "generic_forward", pattern: /^Forwarded message\s*:?\s*$/im, confidence: 0.88 },
] as const;

const headerLabels: Record<string, "from" | "sent" | "to" | "cc" | "subject" | "replyTo" | "messageId"> = {
  from: "from",
  von: "from",
  de: "from",
  från: "from",
  от: "from",
  sent: "sent",
  date: "sent",
  datum: "sent",
  envoyé: "sent",
  skickat: "sent",
  отправлено: "sent",
  to: "to",
  an: "to",
  à: "to",
  till: "to",
  кому: "to",
  cc: "cc",
  kopia: "cc",
  subject: "subject",
  betreff: "subject",
  objet: "subject",
  ämne: "subject",
  тема: "subject",
  "reply-to": "replyTo",
  "message-id": "messageId",
};

function candidate<T>(
  value: T | null,
  confidence: number,
  rawValue?: string,
): Candidate<T> {
  return {
    value,
    confidence,
    source: "forwarded_header",
    ...(rawValue == null ? {} : { rawValue }),
  };
}

export function normalizeEmailAddress(value: string) {
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return trimmed.toLowerCase();
  return `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`;
}

export function parseEmailParticipant(value: string): EmailParticipant | null {
  const clean = value.trim().replace(/^mailto:/i, "");
  const bracketed = clean.match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/);
  const emailMatch = (bracketed?.[2] ?? clean).match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (!emailMatch) return null;
  const emailRaw = emailMatch[0];
  const displayName = bracketed?.[1]?.trim().replace(/^['"]|['"]$/g, "") || null;
  return {
    displayName,
    emailRaw,
    emailNormalized: normalizeEmailAddress(emailRaw),
  };
}

function parseParticipantList(value: string) {
  return value
    .split(/,(?=(?:[^<]*<[^>]*>)*[^>]*$)|;/)
    .map(parseEmailParticipant)
    .filter((item): item is EmailParticipant => item !== null);
}

function normalizeDate(value: string) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function parseHeaderBlock(value: string) {
  const lines = value.split("\n");
  const headers = new Map<string, string>();
  let consumed = 0;
  let currentKey: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      consumed = index + 1;
      break;
    }
    const match = line.match(/^([^:]{2,24}):\s*(.*)$/);
    if (match) {
      const key = headerLabels[match[1].trim().toLowerCase()];
      if (!key) {
        if (headers.size) {
          consumed = index;
          break;
        }
        continue;
      }
      headers.set(key, match[2].trim());
      currentKey = key;
      consumed = index + 1;
      continue;
    }
    if (/^\s+/.test(line) && currentKey) {
      headers.set(currentKey, `${headers.get(currentKey) ?? ""} ${line.trim()}`.trim());
      consumed = index + 1;
      continue;
    }
    if (headers.size) {
      consumed = index;
      break;
    }
  }
  return { headers, consumedLines: consumed };
}

function cleanNote(value: string) {
  return value
    .replace(/^\s*(?:Subject:\s*)?(?:Fwd?|Fw):[^\n]*\n+/i, "")
    .replace(/\n--\s*\n[\s\S]*$/m, "")
    .trim();
}

export function parseForwardedEmail(input: string): ParsedForwardedEmail {
  const source = input.replace(/\r\n?/g, "\n");
  const boundary = boundaryPatterns
    .map((entry) => ({ entry, match: entry.pattern.exec(source) }))
    .filter((item): item is { entry: (typeof boundaryPatterns)[number]; match: RegExpExecArray } => Boolean(item.match))
    .sort((a, b) => a.match.index - b.match.index)[0];
  const warnings: ParseWarning[] = [];

  if (!boundary) {
    warnings.push({
      code: "FORWARD_BOUNDARY_NOT_FOUND",
      message: "No supported forwarded-message boundary was found.",
    });
    return {
      note: { text: null, confidence: 0.1 },
      original: {
        messageId: candidate<string>(null, 0),
        sender: candidate<EmailParticipant>(null, 0),
        recipients: candidate<EmailParticipant[]>(null, 0),
        cc: candidate<EmailParticipant[]>(null, 0),
        subject: candidate<string>(null, 0),
        sentAt: candidate<string>(null, 0),
        bodyText: candidate(source.trim() || null, source.trim() ? 0.35 : 0),
      },
      boundary: { type: null, confidence: 0 },
      warnings,
      overallConfidence: 0.18,
    };
  }

  const boundaryStart = boundary.match.index;
  const boundaryEnd = boundaryStart + boundary.match[0].length;
  const noteText = cleanNote(source.slice(0, boundaryStart));
  const afterBoundary = source.slice(boundaryEnd).replace(/^\s*\n/, "");
  const { headers, consumedLines } = parseHeaderBlock(afterBoundary);
  const lines = afterBoundary.split("\n");
  const bodyText = lines.slice(consumedLines).join("\n").trim();
  const senderRaw = headers.get("from") ?? null;
  const sender = senderRaw ? parseEmailParticipant(senderRaw) : null;
  const recipientsRaw = headers.get("to") ?? null;
  const ccRaw = headers.get("cc") ?? null;
  const sentRaw = headers.get("sent") ?? null;
  const sentAt = sentRaw ? normalizeDate(sentRaw) : null;

  if (headers.size < 2) {
    warnings.push({
      code: "ORIGINAL_HEADERS_UNCERTAIN",
      message: "The forwarded header block contains too few recognized fields.",
    });
  }
  if (!sender) {
    warnings.push({ code: "ORIGINAL_SENDER_MISSING", message: "The original sender could not be parsed." });
  }
  if (!bodyText) {
    warnings.push({ code: "ORIGINAL_BODY_MISSING", message: "The original message body is empty." });
  }

  const headerConfidence = headers.size >= 3 ? 0.96 : headers.size >= 2 ? 0.78 : 0.45;
  const bodyConfidence = bodyText ? 0.96 : 0;
  const criticalScores = [boundary.entry.confidence, sender ? headerConfidence : 0, bodyConfidence];
  const overallConfidence = criticalScores.reduce((sum, score) => sum + score, 0) / criticalScores.length;

  return {
    note: {
      text: noteText || null,
      confidence: noteText ? boundary.entry.confidence : 0.86,
      ...(noteText ? { sourceRange: { start: 0, end: boundaryStart } } : {}),
    },
    original: {
      messageId: candidate(headers.get("messageId") ?? null, headerConfidence, headers.get("messageId")),
      sender: candidate(sender, sender ? headerConfidence : 0, senderRaw ?? undefined),
      recipients: candidate(recipientsRaw ? parseParticipantList(recipientsRaw) : null, recipientsRaw ? headerConfidence : 0, recipientsRaw ?? undefined),
      cc: candidate(ccRaw ? parseParticipantList(ccRaw) : [], ccRaw ? headerConfidence : 0.8, ccRaw ?? undefined),
      subject: candidate(headers.get("subject") ?? null, headers.has("subject") ? headerConfidence : 0, headers.get("subject")),
      sentAt: candidate(sentAt, sentAt ? headerConfidence : 0, sentRaw ?? undefined),
      bodyText: candidate(bodyText || null, bodyConfidence),
    },
    boundary: { type: boundary.entry.type, confidence: boundary.entry.confidence },
    warnings,
    overallConfidence,
  };
}

export async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createDeduplicationFingerprint(input: {
  userId: string;
  messageId?: string | null;
  subject?: string | null;
  sender?: string | null;
  sentAt?: string | null;
  bodyText?: string | null;
}) {
  if (input.messageId) return sha256(`message-id\n${input.userId}\n${input.messageId.trim().toLowerCase()}`);
  return sha256([
    input.userId,
    input.subject?.trim().toLowerCase() ?? "",
    input.sender?.trim().toLowerCase() ?? "",
    input.sentAt ?? "",
    input.bodyText?.replace(/\s+/g, " ").trim() ?? "",
  ].join("\n"));
}

export function sanitizeFilename(value: string) {
  const leaf = value.replaceAll("\\", "/").split("/").pop() ?? "attachment";
  const safe = leaf
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return safe || "attachment";
}
