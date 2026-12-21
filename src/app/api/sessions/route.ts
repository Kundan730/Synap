import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { guardApiRequestAsync } from "@/lib/security";
import {
  deriveSessionTitle,
  shouldAutoGenerateSessionTitle,
  shouldGenerateContextTitle,
} from "@/lib/sessionTitle";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "sessions-list", limit: 60, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const rawLimit = Number(req.nextUrl.searchParams.get("limit") || "50");
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
  const cursor = req.nextUrl.searchParams.get("cursor");
  const cursorDate = cursor ? new Date(cursor) : null;
  const validCursor = cursorDate && !Number.isNaN(cursorDate.getTime()) ? cursorDate : null;

  try {
    const res = validCursor
      ? await query<{
          room: string;
          topic: string;
          title_context: unknown;
          upload_id: string | null;
          view_mode: string;
          used_modes: string[] | null;
          message_count: number;
          thumbnail: string | null;
          share_token: string | null;
          updated_at: Date;
        }>(
          `SELECT room, topic,
                  jsonb_build_object(
                    'topicAuto', state -> 'topicAuto',
                    'topicAiGenerated', state -> 'topicAiGenerated',
                    'topicAiGeneratedAtMessageCount', state -> 'topicAiGeneratedAtMessageCount',
                    'messages', state -> 'messages',
                    'summaryMd', state -> 'summaryMd',
                    'notesMd', state -> 'notesMd',
                    'quizData', state -> 'quizData'
                  ) AS title_context,
                  upload_id, view_mode, used_modes, message_count, thumbnail, share_token, updated_at
           FROM sessions
           WHERE owner_id = $1 AND updated_at < $2
           ORDER BY updated_at DESC
           LIMIT $3`,
          [auth.session.uid, validCursor, limit + 1]
        )
      : await query<{
          room: string;
          topic: string;
          title_context: unknown;
          upload_id: string | null;
          view_mode: string;
          used_modes: string[] | null;
          message_count: number;
          thumbnail: string | null;
          share_token: string | null;
          updated_at: Date;
        }>(
          `SELECT room, topic,
                  jsonb_build_object(
                    'topicAuto', state -> 'topicAuto',
                    'topicAiGenerated', state -> 'topicAiGenerated',
                    'topicAiGeneratedAtMessageCount', state -> 'topicAiGeneratedAtMessageCount',
                    'messages', state -> 'messages',
                    'summaryMd', state -> 'summaryMd',
                    'notesMd', state -> 'notesMd',
                    'quizData', state -> 'quizData'
                  ) AS title_context,
                  upload_id, view_mode, used_modes, message_count, thumbnail, share_token, updated_at
           FROM sessions
           WHERE owner_id = $1
           ORDER BY updated_at DESC
           LIMIT $2`,
          [auth.session.uid, limit + 1]
        );

    const hasMore = res.rows.length > limit;
    const page = hasMore ? res.rows.slice(0, limit) : res.rows;
    const nextCursor =
      hasMore && page[page.length - 1]?.updated_at
        ? new Date(page[page.length - 1].updated_at).toISOString()
        : null;

    const sessions = page.map((s) => {
      const titlePending = shouldGenerateContextTitle(s.title_context, s.topic);
      const generatedTitleIsCurrent =
        !!s.title_context &&
        typeof s.title_context === "object" &&
        !Array.isArray(s.title_context) &&
        (s.title_context as Record<string, unknown>).topicAiGenerated === true &&
        !titlePending;
      const topic = generatedTitleIsCurrent
        ? s.topic || "General Learning"
        : deriveSessionTitle(
            s.topic,
            s.title_context,
            undefined,
            shouldAutoGenerateSessionTitle(s.topic, s.title_context)
          );
      return {
        room: s.room,
        topic,
        titlePending,
        uploadId: s.upload_id ?? null,
        messageCount: Number(s.message_count ?? 0),
        updatedAt: s.updated_at,
        viewMode: s.view_mode || "mermaid",
        usedModes: Array.isArray(s.used_modes) ? s.used_modes : undefined,
        thumbnail: s.thumbnail ?? null,
        shareToken: s.share_token ?? null,
      };
    });

    return NextResponse.json({ sessions, nextCursor, limit });
  } catch (e) {
    console.error("Postgres sessions list error:", e);
    return NextResponse.json({ error: "Failed to load sessions" }, { status: 500 });
  }
}
