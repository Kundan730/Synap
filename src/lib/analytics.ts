export interface AnalyticsSessionSummary {
  room: string;
  viewMode: string;
  usedModes?: string[];
  messageCount: number;
  updatedAt: string | Date;
}

export interface AnalyticsFlashcardSummary {
  dueAt: string | Date;
  repetitions: number;
  lapses: number;
}

export interface ComputedAnalytics {
  totalSessions: number;
  totalMessages: number;
  streakDays: number;
  activeDays: number;
  weekly: Array<{ day: string; dateKey: string; sessions: number; messages: number }>;
  modeBreakdown: Array<{ mode: string; count: number; pct: number }>;
  flashcardStats: {
    total: number;
    dueNow: number;
    mastered: number;
    retentionPct: number;
  };
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function computeStudyAnalytics(
  sessions: AnalyticsSessionSummary[],
  flashcards: AnalyticsFlashcardSummary[] = [],
  now = new Date()
): ComputedAnalytics {
  const totalSessions = sessions.length;
  const totalMessages = sessions.reduce((s, r) => s + (r.messageCount || 0), 0);

  const byLocalDay = new Map<string, { sessions: number; messages: number }>();
  const modeCounts = new Map<string, number>();

  for (const s of sessions) {
    const dt = new Date(s.updatedAt);
    if (!Number.isNaN(dt.getTime())) {
      const key = formatLocalDateKey(dt);
      const curr = byLocalDay.get(key) ?? { sessions: 0, messages: 0 };
      curr.sessions += 1;
      curr.messages += s.messageCount || 0;
      byLocalDay.set(key, curr);
    }

    const modes = new Set<string>(
      Array.isArray(s.usedModes) && s.usedModes.length > 0 ? s.usedModes : [s.viewMode || "mermaid"]
    );
    for (const m of modes) {
      if (!m) continue;
      modeCounts.set(m, (modeCounts.get(m) ?? 0) + 1);
    }
  }

  const weekly: ComputedAnalytics["weekly"] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = formatLocalDateKey(d);
    const entry = byLocalDay.get(key) ?? { sessions: 0, messages: 0 };
    weekly.push({
      day: DAY_NAMES[d.getDay()],
      dateKey: key,
      sessions: entry.sessions,
      messages: entry.messages,
    });
  }

  // Keep streak alive if user studied yesterday even if they haven't started today's session yet.
  let streakDays = 0;
  const startOffset = byLocalDay.has(formatLocalDateKey(now)) ? 0 : 1;
  for (let i = startOffset; i < 365; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    if (byLocalDay.has(formatLocalDateKey(d))) {
      streakDays += 1;
    } else {
      break;
    }
  }

  const totalModeHits = Array.from(modeCounts.values()).reduce((a, b) => a + b, 0) || 1;
  const modeBreakdown = Array.from(modeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([mode, count]) => ({
      mode,
      count,
      pct: Math.round((count / totalModeHits) * 100),
    }));

  const nowMs = now.getTime();
  const total = flashcards.length;
  let dueNow = 0;
  let mastered = 0;
  let totalReps = 0;
  let totalLapses = 0;
  for (const card of flashcards) {
    const dueMs = new Date(card.dueAt).getTime();
    if (!Number.isNaN(dueMs) && dueMs <= nowMs) dueNow += 1;
    if ((card.repetitions || 0) >= 2 && (card.lapses || 0) <= card.repetitions) mastered += 1;
    totalReps += card.repetitions || 0;
    totalLapses += card.lapses || 0;
  }
  const attempts = totalReps + totalLapses;
  const retentionPct = attempts > 0 ? Math.round((totalReps / attempts) * 100) : total > 0 ? 100 : 0;

  return {
    totalSessions,
    totalMessages,
    streakDays,
    activeDays: byLocalDay.size,
    weekly,
    modeBreakdown,
    flashcardStats: { total, dueNow, mastered, retentionPct },
  };
}
