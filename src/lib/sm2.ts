import crypto from "crypto";

export interface FlashcardSchedule {
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
  lapses: number;
  dueAt: Date;
}

export type ReviewQuality = 0 | 3 | 4 | 5; // Again=0, Hard=3, Good=4, Easy=5

const DAY_MS = 24 * 60 * 60 * 1000;

export function normalizeCardFrontHash(front: string): string {
  return crypto
    .createHash("sha256")
    .update(front.trim().toLowerCase().replace(/\s+/g, " "))
    .digest("hex")
    .slice(0, 24);
}

/**
 * Pure SM-2 spaced-repetition scheduler.
 */
export function reviewCard(
  current: Pick<FlashcardSchedule, "intervalDays" | "easeFactor" | "repetitions" | "lapses">,
  quality: ReviewQuality,
  now = new Date()
): FlashcardSchedule {
  let easeFactor = Number.isFinite(current.easeFactor) ? current.easeFactor : 2.5;
  let repetitions = Math.max(0, current.repetitions || 0);
  let intervalDays = Math.max(0, current.intervalDays || 0);
  let lapses = Math.max(0, current.lapses || 0);

  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
    lapses += 1;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      intervalDays,
      easeFactor: Math.round(easeFactor * 100) / 100,
      repetitions,
      lapses,
      dueAt: new Date(now.getTime() + 10 * 60 * 1000), // retry in 10 minutes
    };
  }

  easeFactor = Math.max(
    1.3,
    easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
  );

  if (repetitions === 0) {
    intervalDays = quality === 5 ? 4 : 1;
  } else if (repetitions === 1) {
    intervalDays = quality === 3 ? 3 : quality === 5 ? 8 : 6;
  } else {
    const mult = quality === 3 ? 0.85 : quality === 5 ? 1.3 : 1.0;
    intervalDays = Math.max(1, Math.round(intervalDays * easeFactor * mult));
  }

  repetitions += 1;

  return {
    intervalDays,
    easeFactor: Math.round(easeFactor * 100) / 100,
    repetitions,
    lapses,
    dueAt: new Date(now.getTime() + intervalDays * DAY_MS),
  };
}
