import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  guardApiRequestAsync,
  isSafeId,
  isSafeRoom,
  readJsonBody,
} from "@/lib/security";
import {
  deriveSessionTitle,
  shouldAutoGenerateSessionTitle,
  shouldGenerateContextTitle,
} from "@/lib/sessionTitle";

import { BoardActionSchema } from "@/lib/teachBoard";

const MAX_STATE_BYTES = 768 * 1024;

const ViewModeEnum = z.enum([
  "teach",
  "mermaid",
  "desmos",
  "html",
  "video",
  "drawing",
  "code",
  "quiz",
  "manim",
  "geogebra",
]);

const BoardEnvelopeSchema = z.object({
  id: z.string().max(80),
  action: BoardActionSchema,
  author: z.enum(["ai", "user"]),
  createdAt: z.number(),
  spokenNote: z.string().max(300).optional(),
});

const MessageSchema = z.object({
  id: z.string().max(120),
  role: z.enum(["user", "ai"]),
  text: z.string().max(12_000),
  time: z.string().max(32),
  createdAt: z.number().optional(),
});

const SessionStateSchema = z.object({
  topic: z.string().max(160).optional(),
  topicAuto: z.boolean().optional(),
  topicAiGenerated: z.boolean().optional(),
  topicAiGeneratedAtMessageCount: z.number().int().nonnegative().optional(),
  uploadId: z.string().max(64).optional(),
  messages: z.array(MessageSchema).max(500).optional(),
  mermaidCode: z.string().max(30_000).optional(),
  viewMode: ViewModeEnum.optional(),
  usedModes: z.array(ViewModeEnum).max(20).optional(),
  desmosEquations: z.array(z.string().max(500)).max(40).optional(),
  htmlAppletCode: z.string().max(120_000).optional(),
  videoId: z.string().max(24).optional(),
  sandboxCode: z.string().max(80_000).optional(),
  sandboxLang: z.string().max(32).optional(),
  quizData: z
    .object({
      question: z.string().max(1000),
      options: z.array(z.string().max(400)).min(2).max(6),
      correctAnswerIndex: z.number().int().min(0).max(5),
      explanation: z.string().max(2000),
    })
    .nullable()
    .optional(),
  geogebraCommands: z.array(z.string().max(400)).max(60).optional(),
  geogebraApp: z.enum(["graphing", "geometry", "3d", "classic", "scientific"]).optional(),
  teachActions: z.array(BoardEnvelopeSchema).max(400).optional(),
  notesMd: z.string().max(40_000).optional(),
  summaryMd: z.string().max(24_000).optional(),
  manimVideoUrl: z.string().max(500).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "session-get", limit: 60, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const room = req.nextUrl.searchParams.get("room");
  if (!isSafeRoom(room)) {
    return NextResponse.json({ error: 'Invalid "room" parameter' }, { status: 400 });
  }

  try {
    const res = await query<{
      state: unknown;
      version: number;
      updated_at: Date;
      created_at: Date;
      upload_id: string | null;
      topic: string | null;
      share_token: string | null;
    }>(
      `SELECT state, version, updated_at, created_at, upload_id, topic, share_token
       FROM sessions WHERE room = $1 AND owner_id = $2 LIMIT 1`,
      [room, auth.session.uid]
    );
    const row = res.rows[0];
    if (!row) {
      return NextResponse.json({ state: null, version: 0, updatedAt: null, shareToken: null });
    }
    const savedState =
      row.state && typeof row.state === "object" && !Array.isArray(row.state)
        ? (row.state as Record<string, unknown>)
        : {};
    const topicAuto = shouldAutoGenerateSessionTitle(row.topic, savedState);
    const titlePending = shouldGenerateContextTitle(savedState, row.topic);
    const topic =
      savedState.topicAiGenerated === true && !titlePending
        ? row.topic || deriveSessionTitle(row.topic, row.state, undefined, topicAuto)
        : deriveSessionTitle(row.topic, row.state, undefined, topicAuto);
    const state =
      row.state && typeof row.state === "object" && !Array.isArray(row.state)
        ? { ...savedState, topic, topicAuto }
        : row.state;
    return NextResponse.json({
      state: state ?? null,
      version: Number(row.version ?? 1),
      updatedAt: row.updated_at ?? null,
      createdAt: row.created_at ?? null,
      uploadId: row.upload_id ?? null,
      topic,
      topicAuto,
      shareToken: row.share_token ?? null,
    });
  } catch (e) {
    console.error("Postgres session GET error:", e);
    return NextResponse.json({ error: "Failed to load session" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "session-post", limit: 120, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const bodyResult = await readJsonBody<{
    room?: unknown;
    state?: unknown;
    expectedVersion?: unknown;
    thumbnail?: unknown;
  }>(req);
  if (!bodyResult.ok) return bodyResult.response;

  const { room, state, expectedVersion, thumbnail } = bodyResult.data;
  const validThumbnail =
    typeof thumbnail === "string" &&
    thumbnail.length <= 80_000 &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(thumbnail)
      ? thumbnail
      : null;

  if (!isSafeRoom(room)) {
    return NextResponse.json({ error: 'Invalid "room"' }, { status: 400 });
  }
  const parsed = SessionStateSchema.safeParse(state);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid session state shape" }, { status: 400 });
  }

  const validState = parsed.data;
  const byteSize = Buffer.byteLength(JSON.stringify(validState), "utf8");
  if (byteSize > MAX_STATE_BYTES) {
    return NextResponse.json(
      { error: `state too large (max ${MAX_STATE_BYTES} bytes)` },
      { status: 413 }
    );
  }

  try {
    const existingRes = await query<{
      owner_id: string;
      version: number;
      used_modes: string[] | null;
      topic: string | null;
      state: unknown;
    }>(`SELECT owner_id, version, used_modes, topic, state FROM sessions WHERE room = $1 LIMIT 1`, [room]);
    const existing = existingRes.rows[0];

    if (existing && existing.owner_id !== auth.session.uid) {
      return NextResponse.json({ error: "Forbidden room" }, { status: 403 });
    }

    const currVersion = Number(existing?.version ?? 0);
    if (
      typeof expectedVersion === "number" &&
      expectedVersion > 0 &&
      currVersion > 0 &&
      expectedVersion !== currVersion
    ) {
      return NextResponse.json(
        { error: "Session was updated elsewhere", version: currVersion },
        { status: 409 }
      );
    }

    const messages = validState.messages ?? [];
    const topicAuto = shouldAutoGenerateSessionTitle(validState.topic, validState);
    const existingState =
      existing?.state && typeof existing.state === "object" && !Array.isArray(existing.state)
        ? (existing.state as Record<string, unknown>)
        : {};
    const generatedAt = Number(
      validState.topicAiGeneratedAtMessageCount ?? existingState.topicAiGeneratedAtMessageCount
    );
    const hasGeneratedTitle =
      validState.topicAiGenerated === true || existingState.topicAiGenerated === true;
    const titleIsFresh =
      topicAuto && hasGeneratedTitle && Number.isFinite(generatedAt) && messages.length < generatedAt + 8;
    const topicAiGenerated = titleIsFresh;
    const topicAiGeneratedAtMessageCount = titleIsFresh ? generatedAt : undefined;
    const topic = titleIsFresh
      ? existing?.topic || validState.topic || "General Learning"
      : deriveSessionTitle(validState.topic, validState, existing?.topic, topicAuto);
    const uploadId = validState.uploadId && isSafeId(validState.uploadId) ? validState.uploadId : null;

    const mergedModes = Array.from(
      new Set<string>([
        ...(Array.isArray(existing?.used_modes) ? existing.used_modes : []),
        ...(validState.usedModes ?? []),
        ...(validState.viewMode ? [validState.viewMode] : []),
      ])
    ).slice(0, 12);

    const now = new Date();
    const nextVersion = currVersion + 1;
    const nextState = {
      ...validState,
      topic,
      topicAuto,
      topicAiGenerated,
      ...(topicAiGeneratedAtMessageCount !== undefined ? { topicAiGeneratedAtMessageCount } : {}),
      usedModes: mergedModes,
    };

    await query(
      `INSERT INTO sessions (room, owner_id, topic, upload_id, view_mode, used_modes, message_count, state, version, thumbnail, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9, $10, $11, $11)
       ON CONFLICT (room) DO UPDATE SET
         topic = EXCLUDED.topic,
         upload_id = EXCLUDED.upload_id,
         view_mode = EXCLUDED.view_mode,
         used_modes = EXCLUDED.used_modes,
         message_count = EXCLUDED.message_count,
         state = EXCLUDED.state,
         version = EXCLUDED.version,
         thumbnail = COALESCE(EXCLUDED.thumbnail, sessions.thumbnail),
         updated_at = EXCLUDED.updated_at`,
      [
        room,
        auth.session.uid,
        topic,
        uploadId,
        validState.viewMode ?? "teach",
        JSON.stringify(mergedModes),
        messages.length,
        JSON.stringify(nextState),
        nextVersion,
        validThumbnail,
        now,
      ]
    );

    return NextResponse.json({ success: true, version: nextVersion, updatedAt: now });
  } catch (e) {
    console.error("Postgres session POST error:", e);
    return NextResponse.json({ error: "Failed to save session" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "session-delete", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const room = req.nextUrl.searchParams.get("room");
  if (!isSafeRoom(room)) {
    return NextResponse.json({ error: 'Invalid "room"' }, { status: 400 });
  }

  try {
    const res = await query(`DELETE FROM sessions WHERE room = $1 AND owner_id = $2`, [
      room,
      auth.session.uid,
    ]);
    if (!res.rowCount) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("Postgres session DELETE error:", e);
    return NextResponse.json({ error: "Failed to delete session" }, { status: 500 });
  }
}
