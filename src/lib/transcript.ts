/**
 * Pure transcription deduplication, echo suppression, and turn coalescing helpers.
 *
 * LiveKit's `RoomIO` publishes `ParalellTextOutput` (both legacy `RoomEvent.TranscriptionReceived`
 * and modern `lk.transcription` text streams) with independent `shortuuid("SG_")` segment IDs.
 * Combining both streams naively by ID causes duplicate/stuttered AI bubbles. Additionally,
 * speaker bleed or overlapping Gemini Live turns can echo AI text back on the user's mic stream.
 */

export interface TranscriptEntry {
  id: string;
  text: string;
  final: boolean;
  createdAt: number;
  order?: number;
}

export interface ChatMessageEntry {
  id: string;
  role: "user" | "ai";
  text: string;
  time: string;
  createdAt?: number;
}

export function normalizeTranscriptText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(norm: string): Set<string> {
  if (!norm) return new Set();
  return new Set(norm.split(" ").filter(Boolean));
}

/**
 * Returns similarity in [0, 1] combining exact match, substring containment,
 * token containment (for >= 3 tokens), and Jaccard similarity.
 */
export function computeTranscriptOverlap(a: string, b: string): number {
  const na = normalizeTranscriptText(a);
  const nb = normalizeTranscriptText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 12 && longer.includes(shorter)) {
    return 1;
  }

  const ta = tokenize(na);
  const tb = tokenize(nb);
  if (ta.size === 0 || tb.size === 0) return 0;

  let shared = 0;
  for (const tok of ta) {
    if (tb.has(tok)) shared++;
  }
  const minSize = Math.min(ta.size, tb.size);
  const unionSize = ta.size + tb.size - shared;
  const jaccard = unionSize > 0 ? shared / unionSize : 0;
  const containment = minSize >= 3 ? shared / minSize : 0;
  return Math.max(jaccard, containment);
}

function timesWithin(a: number, b: number, windowMs: number): boolean {
  if (!a || !b) return true;
  return Math.abs(a - b) <= windowMs;
}

/**
 * Deduplicate and merge modern `lk.transcription` text-stream segments (preferred) with
 * legacy `RoomEvent.TranscriptionReceived` fallback segments so `ParalellTextOutput`'s
 * independent `SG_` IDs never produce duplicate or stuttered bubbles.
 */
export function dedupeTranscriptTurns(
  streamTurns: TranscriptEntry[],
  legacyTurns: TranscriptEntry[],
  windowMs = 20_000
): TranscriptEntry[] {
  const byId = new Map<string, TranscriptEntry & { order: number }>();
  let seq = 0;

  const upsert = (entry: TranscriptEntry) => {
    const text = entry.text.trim();
    if (!text) return;
    const existing = byId.get(entry.id);
    byId.set(entry.id, {
      id: entry.id,
      text: existing && existing.text.length > text.length ? existing.text : text,
      final: Boolean(entry.final || existing?.final),
      createdAt: existing?.createdAt || entry.createdAt || 0,
      order: existing?.order ?? entry.order ?? seq++,
    });
  };

  for (const s of streamTurns) {
    upsert(s);
  }

  const streamList = Array.from(byId.values());

  // Only add legacy segments that don't duplicate an authoritative text-stream segment.
  for (const l of legacyTurns) {
    const text = l.text.trim();
    if (!text) continue;
    if (byId.has(l.id)) {
      upsert(l);
      continue;
    }
    const overlapsStream = streamList.some(
      (s) =>
        timesWithin(s.createdAt, l.createdAt, windowMs) &&
        (normalizeTranscriptText(s.text).length >= 6 || normalizeTranscriptText(l.text).length >= 6) &&
        computeTranscriptOverlap(s.text, text) >= 0.55
    );
    if (!overlapsStream) {
      upsert(l);
    }
  }

  const sorted = Array.from(byId.values()).sort(
    (a, b) => a.createdAt - b.createdAt || a.order - b.order
  );

  // Collapse near-identical consecutive same-speaker duplicates (e.g. re-emitted stream IDs).
  const collapsed: Array<TranscriptEntry & { order: number }> = [];
  for (const item of sorted) {
    const prev = collapsed[collapsed.length - 1];
    if (
      prev &&
      timesWithin(prev.createdAt, item.createdAt, windowMs) &&
      normalizeTranscriptText(prev.text).length >= 10 &&
      normalizeTranscriptText(item.text).length >= 10 &&
      computeTranscriptOverlap(prev.text, item.text) >= 0.85
    ) {
      collapsed[collapsed.length - 1] = {
        ...prev,
        text: item.text.length >= prev.text.length ? item.text : prev.text,
        final: prev.final || item.final,
        createdAt: prev.createdAt || item.createdAt,
      };
    } else {
      collapsed.push(item);
    }
  }

  return collapsed;
}

/**
 * Returns true if a voice-transcribed `user` segment is actually a duplicate of an
 * explicit typed message or an echo / cross-routed copy of an AI turn.
 * Short utterances (< 10 chars or < 3 words) are never fuzzy-suppressed against AI speech
 * so replies like "yes", "okay", or "got it" are always preserved.
 */
export function isEchoOrDuplicateUserTurn(
  userTurn: TranscriptEntry,
  agentTurns: TranscriptEntry[],
  explicitUserMessages: ChatMessageEntry[],
  windowMs = 45_000
): boolean {
  const norm = normalizeTranscriptText(userTurn.text);
  if (!norm) return true;

  for (const m of explicitUserMessages) {
    if (m.role !== "user") continue;
    if (
      timesWithin(m.createdAt ?? 0, userTurn.createdAt, 15_000) &&
      computeTranscriptOverlap(m.text, userTurn.text) >= 0.9
    ) {
      return true;
    }
  }

  const wordCount = norm.split(" ").filter(Boolean).length;
  if (norm.length < 10 && wordCount < 3) {
    return false;
  }

  for (const ai of agentTurns) {
    if (!timesWithin(ai.createdAt, userTurn.createdAt, windowMs)) continue;
    if (computeTranscriptOverlap(ai.text, userTurn.text) >= 0.65) {
      return true;
    }
  }

  return false;
}

/**
 * Coalesce consecutive AI bubbles produced when a single spoken turn splits mid-sentence,
 * while avoiding stuttered concatenation if the second segment already repeats the first.
 */
export function coalesceChatMessages(messages: ChatMessageEntry[]): ChatMessageEntry[] {
  const coalesced: ChatMessageEntry[] = [];
  for (const msg of messages) {
    const prev = coalesced[coalesced.length - 1];
    if (
      prev &&
      prev.role === "ai" &&
      msg.role === "ai" &&
      !/[.!?…:"')\]]$/.test(prev.text.trim()) &&
      Math.abs((msg.createdAt ?? 0) - (prev.createdAt ?? 0)) < 12_000
    ) {
      const prevNorm = normalizeTranscriptText(prev.text);
      const msgNorm = normalizeTranscriptText(msg.text);
      if (prevNorm && msgNorm && computeTranscriptOverlap(prev.text, msg.text) >= 0.78) {
        // Keep the fuller segment instead of concatenating repeated words.
        coalesced[coalesced.length - 1] =
          msg.text.trim().length >= prev.text.trim().length
            ? {
                ...prev,
                text: msg.text.trim(),
                time: msg.time || prev.time,
                createdAt: msg.createdAt ?? prev.createdAt,
              }
            : prev;
        continue;
      }

      coalesced[coalesced.length - 1] = {
        ...prev,
        text: `${prev.text.trimEnd()} ${msg.text.trimStart()}`,
        time: msg.time || prev.time,
        createdAt: msg.createdAt ?? prev.createdAt,
      };
    } else {
      coalesced.push(msg);
    }
  }
  return coalesced;
}
