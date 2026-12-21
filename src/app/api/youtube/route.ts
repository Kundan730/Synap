import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { guardApiRequestAsync, publicErrorMessage } from "@/lib/security";
import { extractYouTubeId, searchYouTubeVideos } from "@/lib/youtube";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "youtube-search", limit: 30, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  const rawQuery = (req.nextUrl.searchParams.get("q") || "").trim();
  if (rawQuery.length < 2 || rawQuery.length > 160) {
    return NextResponse.json(
      { error: "Search query must be between 2 and 160 characters" },
      { status: 400 }
    );
  }

  const directId = extractYouTubeId(rawQuery);
  if (directId) {
    return NextResponse.json(
      {
        results: [
          {
            videoId: directId,
            title: "Direct YouTube Video",
            channel: "YouTube",
            thumbnail: `https://i.ytimg.com/vi/${directId}/mqdefault.jpg`,
          },
        ],
      },
      { headers: { "Cache-Control": "private, max-age=120" } }
    );
  }

  try {
    const results = await searchYouTubeVideos(rawQuery, 6);
    return NextResponse.json(
      { results },
      { headers: { "Cache-Control": "private, max-age=120" } }
    );
  } catch (err) {
    console.error("YouTube search API error:", err);
    return NextResponse.json(
      { error: publicErrorMessage(err, "Failed to search YouTube") },
      { status: 502 }
    );
  }
}
