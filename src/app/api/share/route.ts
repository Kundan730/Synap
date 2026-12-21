import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { guardApiRequestAsync, isSafeRoom, readJsonBody } from "@/lib/security";

function isSafeShareToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{16,48}$/.test(token);
}

export async function GET(req: NextRequest) {
  const blocked = await guardApiRequestAsync(req, {
    bucket: "share-get",
    limit: 60,
    windowMs: 60_000,
  });
  if (blocked) return blocked;

  const token = req.nextUrl.searchParams.get("token");
  if (!isSafeShareToken(token)) {
    return NextResponse.json({ error: "Invalid share token" }, { status: 400 });
  }

  try {
    const res = await query<{
      topic: string;
      view_mode: string;
      thumbnail: string | null;
      state: Record<string, unknown> | null;
      updated_at: Date;
      shared_at: Date | null;
    }>(
      `SELECT topic, view_mode, thumbnail, state, updated_at, shared_at
       FROM sessions WHERE share_token = $1 LIMIT 1`,
      [token]
    );
    const row = res.rows[0];
    if (!row) {
      return NextResponse.json({ error: "Shared session not found" }, { status: 404 });
    }
    const s = row.state ?? {};
    return NextResponse.json({
      topic: row.topic,
      viewMode: row.view_mode,
      thumbnail: row.thumbnail ?? null,
      updatedAt: row.updated_at,
      sharedAt: row.shared_at,
      notesMd: typeof s.notesMd === "string" ? s.notesMd : "",
      summaryMd: typeof s.summaryMd === "string" ? s.summaryMd : "",
      mermaidCode: typeof s.mermaidCode === "string" ? s.mermaidCode : "",
      desmosEquations: Array.isArray(s.desmosEquations) ? s.desmosEquations : [],
      geogebraCommands: Array.isArray(s.geogebraCommands) ? s.geogebraCommands : [],
      sandboxLang: typeof s.sandboxLang === "string" ? s.sandboxLang : "react",
      sandboxCode: typeof s.sandboxCode === "string" ? s.sandboxCode : "",
    });
  } catch (err) {
    console.error("Share GET error:", err);
    return NextResponse.json({ error: "Failed to load shared session" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "share-post", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const body = await readJsonBody<{ room?: unknown }>(req);
  if (!body.ok) return body.response;
  const { room } = body.data;
  if (!isSafeRoom(room)) {
    return NextResponse.json({ error: 'Invalid "room"' }, { status: 400 });
  }

  try {
    const existing = await query<{ owner_id: string; share_token: string | null }>(
      `SELECT owner_id, share_token FROM sessions WHERE room = $1 LIMIT 1`,
      [room]
    );
    const row = existing.rows[0];
    if (!row) {
      return NextResponse.json(
        { error: "Save the session first before creating a share link." },
        { status: 404 }
      );
    }
    if (row.owner_id !== auth.session.uid) {
      return NextResponse.json({ error: "Forbidden room" }, { status: 403 });
    }

    const token = row.share_token || crypto.randomBytes(18).toString("base64url");
    if (!row.share_token) {
      await query(
        `UPDATE sessions SET share_token = $1, shared_at = NOW() WHERE room = $2 AND owner_id = $3`,
        [token, room, auth.session.uid]
      );
    }
    return NextResponse.json({ shareToken: token, path: `/share/${token}` });
  } catch (err) {
    console.error("Share POST error:", err);
    return NextResponse.json({ error: "Failed to create share link" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "share-delete", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const room = req.nextUrl.searchParams.get("room");
  if (!isSafeRoom(room)) {
    return NextResponse.json({ error: 'Invalid "room"' }, { status: 400 });
  }

  try {
    await query(
      `UPDATE sessions SET share_token = NULL, shared_at = NULL WHERE room = $1 AND owner_id = $2`,
      [room, auth.session.uid]
    );
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Share DELETE error:", err);
    return NextResponse.json({ error: "Failed to revoke share link" }, { status: 500 });
  }
}
