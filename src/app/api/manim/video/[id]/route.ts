import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { query } from "@/lib/db";
import { guardApiRequestAsync, isSafeId } from "@/lib/security";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "manim-video", limit: 120, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const { id } = await context.params;
  if (!isSafeId(id)) {
    return NextResponse.json({ error: "Invalid video id" }, { status: 400 });
  }

  try {
    const metaRes = await query<{ size_bytes: number; content_type: string }>(
      `SELECT size_bytes, content_type FROM manim_videos WHERE id = $1 LIMIT 1`,
      [id]
    );
    const meta = metaRes.rows[0];
    if (!meta) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    const totalSize = Number(meta.size_bytes || 0);
    const rangeHeader = req.headers.get("range");

    if (rangeHeader && totalSize > 0) {
      const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = Math.min(totalSize - 1, Number(match[1]));
        const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
        const length = end - start + 1;
        if (start >= 0 && length > 0) {
          // Postgres substring() on BYTEA is 1-indexed.
          const sliceRes = await query<{ chunk: Buffer }>(
            `SELECT substring(data from $2 for $3) AS chunk FROM manim_videos WHERE id = $1 LIMIT 1`,
            [id, start + 1, length]
          );
          const buf = sliceRes.rows[0]?.chunk;
          if (!buf) {
            return NextResponse.json({ error: "Video not found" }, { status: 404 });
          }
          return new NextResponse(new Uint8Array(buf), {
            status: 206,
            headers: {
              "Content-Type": meta.content_type || "video/mp4",
              "Content-Range": `bytes ${start}-${end}/${totalSize}`,
              "Accept-Ranges": "bytes",
              "Content-Length": String(buf.byteLength),
              "Cache-Control": "private, max-age=604800",
            },
          });
        }
      }
    }

    const fullRes = await query<{ data: Buffer }>(
      `SELECT data FROM manim_videos WHERE id = $1 LIMIT 1`,
      [id]
    );
    const data = fullRes.rows[0]?.data;
    if (!data) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": meta.content_type || "video/mp4",
        "Accept-Ranges": "bytes",
        "Content-Length": String(data.byteLength),
        "Cache-Control": "private, max-age=604800",
      },
    });
  } catch (err) {
    console.error("Manim video stream error:", err);
    return NextResponse.json({ error: "Failed to stream video" }, { status: 500 });
  }
}
