import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { ThinkingLevel, Type } from "@google/genai";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { GEMINI_MODEL, geminiGenerateText, getGeminiApiKey } from "@/lib/gemini";
import {
  guardApiRequestAsync,
  isSafeId,
  publicErrorMessage,
  readJsonBody,
} from "@/lib/security";
import { normalizeCardFrontHash, reviewCard, type ReviewQuality } from "@/lib/sm2";

const CreateCardSchema = z.object({
  front: z.string().trim().min(1).max(600),
  back: z.string().trim().min(1).max(1600),
  topic: z.string().trim().max(120).optional(),
  room: z.string().trim().max(64).optional(),
});

const GenerateSchema = z.object({
  generateFromNotes: z.string().trim().min(20).max(16_000),
  topic: z.string().trim().max(120).optional(),
  room: z.string().trim().max(64).optional(),
  count: z.number().int().min(1).max(10).optional(),
});

const ReviewSchema = z.object({
  id: z.string(),
  quality: z.union([z.literal(0), z.literal(3), z.literal(4), z.literal(5)]),
});

interface FlashcardRow {
  id: string;
  front: string;
  back: string;
  topic: string;
  room: string | null;
  interval_days: number;
  ease_factor: number;
  repetitions: number;
  lapses: number;
  due_at: Date;
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "flashcards-get", limit: 60, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const dueOnly = req.nextUrl.searchParams.get("due") === "true";

  try {
    const res = dueOnly
      ? await query<FlashcardRow>(
          `SELECT id, front, back, topic, room, interval_days, ease_factor, repetitions, lapses, due_at
           FROM flashcards WHERE owner_id = $1 AND due_at <= NOW()
           ORDER BY due_at ASC LIMIT 100`,
          [auth.session.uid]
        )
      : await query<FlashcardRow>(
          `SELECT id, front, back, topic, room, interval_days, ease_factor, repetitions, lapses, due_at
           FROM flashcards WHERE owner_id = $1
           ORDER BY due_at ASC LIMIT 100`,
          [auth.session.uid]
        );

    return NextResponse.json({
      cards: res.rows.map((c) => ({
        id: c.id,
        front: c.front,
        back: c.back,
        topic: c.topic ?? "General",
        room: c.room ?? null,
        intervalDays: c.interval_days ?? 0,
        easeFactor: c.ease_factor ?? 2.5,
        repetitions: c.repetitions ?? 0,
        lapses: c.lapses ?? 0,
        dueAt: c.due_at,
      })),
    });
  } catch (err) {
    console.error("Flashcards GET error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to load flashcards") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "flashcards-post", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody(req);
  if (!bodyResult.ok) return bodyResult.response;

  try {
    const now = new Date();

    if ("generateFromNotes" in bodyResult.data) {
      const parsed = GenerateSchema.safeParse(bodyResult.data);
      if (!parsed.success) {
        return NextResponse.json({ error: "Provide at least 20 chars of notes." }, { status: 400 });
      }
      if (!getGeminiApiKey()) {
        return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
      }

      const raw = await geminiGenerateText({
        prompt: `Create ${parsed.data.count ?? 5} crisp active-recall flashcards from this material:\n\n${parsed.data.generateFromNotes}`,
        systemInstruction:
          "Return JSON with `cards`: array of `{ front, back }` pairs suitable for spaced repetition. Keep questions specific and answers concise (1-3 sentences).",
        model: GEMINI_MODEL,
        thinkingLevel: ThinkingLevel.LOW,
        temperature: 0.3,
        maxTokens: 1200,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            cards: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  front: { type: Type.STRING },
                  back: { type: Type.STRING },
                },
                required: ["front", "back"],
              },
            },
          },
          required: ["cards"],
        },
        timeoutMs: 22_000,
      });

      const gen = JSON.parse(raw) as { cards?: Array<{ front?: string; back?: string }> };
      const items = (gen.cards ?? [])
        .filter((c) => typeof c.front === "string" && typeof c.back === "string")
        .slice(0, parsed.data.count ?? 5);

      let added = 0;
      for (const item of items) {
        const front = item.front!.trim().slice(0, 600);
        const back = item.back!.trim().slice(0, 1600);
        if (!front || !back) continue;
        const frontHash = normalizeCardFrontHash(front);
        const ins = await query(
          `INSERT INTO flashcards (id, owner_id, front_hash, front, back, topic, room, due_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
           ON CONFLICT (owner_id, front_hash) DO NOTHING`,
          [
            crypto.randomUUID(),
            auth.session.uid,
            frontHash,
            front,
            back,
            parsed.data.topic || "General Learning",
            parsed.data.room || null,
            now,
          ]
        );
        if (ins.rowCount && ins.rowCount > 0) added += 1;
      }

      return NextResponse.json({ added, totalGenerated: items.length });
    }

    const parsed = CreateCardSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid flashcard fields" }, { status: 400 });
    }
    const frontHash = normalizeCardFrontHash(parsed.data.front);
    await query(
      `INSERT INTO flashcards (id, owner_id, front_hash, front, back, topic, room, due_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
       ON CONFLICT (owner_id, front_hash) DO UPDATE SET
         back = EXCLUDED.back,
         topic = EXCLUDED.topic`,
      [
        crypto.randomUUID(),
        auth.session.uid,
        frontHash,
        parsed.data.front,
        parsed.data.back,
        parsed.data.topic || "General Learning",
        parsed.data.room || null,
        now,
      ]
    );
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Flashcards POST error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to save flashcard") },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "flashcards-review", limit: 120, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody(req);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = ReviewSchema.safeParse(bodyResult.data);
  if (!parsed.success || !isSafeId(parsed.data.id)) {
    return NextResponse.json({ error: "Invalid review request" }, { status: 400 });
  }

  try {
    const found = await query<{
      interval_days: number;
      ease_factor: number;
      repetitions: number;
      lapses: number;
    }>(
      `SELECT interval_days, ease_factor, repetitions, lapses
       FROM flashcards WHERE id = $1 AND owner_id = $2 LIMIT 1`,
      [parsed.data.id, auth.session.uid]
    );
    const card = found.rows[0];
    if (!card) {
      return NextResponse.json({ error: "Flashcard not found" }, { status: 404 });
    }

    const next = reviewCard(
      {
        intervalDays: Number(card.interval_days ?? 0),
        easeFactor: Number(card.ease_factor ?? 2.5),
        repetitions: Number(card.repetitions ?? 0),
        lapses: Number(card.lapses ?? 0),
      },
      parsed.data.quality as ReviewQuality
    );

    await query(
      `UPDATE flashcards SET
         interval_days = $1, ease_factor = $2, repetitions = $3, lapses = $4,
         due_at = $5, last_reviewed_at = NOW()
       WHERE id = $6 AND owner_id = $7`,
      [
        next.intervalDays,
        next.easeFactor,
        next.repetitions,
        next.lapses,
        next.dueAt,
        parsed.data.id,
        auth.session.uid,
      ]
    );

    return NextResponse.json({ id: parsed.data.id, ...next });
  } catch (err) {
    console.error("Flashcards PATCH error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to update flashcard") },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!isSafeId(id)) {
    return NextResponse.json({ error: "Invalid flashcard id" }, { status: 400 });
  }

  try {
    await query(`DELETE FROM flashcards WHERE id = $1 AND owner_id = $2`, [id, auth.session.uid]);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to delete flashcard" }, { status: 500 });
  }
}
