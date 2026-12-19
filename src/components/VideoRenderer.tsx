"use client";

import { AlertTriangle, ExternalLink } from "lucide-react";

const SAFE_YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export default function VideoRenderer({ videoId }: { videoId: string }) {
  const trimmed = (videoId || "").trim();
  const isValid = SAFE_YOUTUBE_ID_RE.test(trimmed);

  if (!isValid) {
    return (
      <div className="w-full h-full min-h-[400px] rounded-[24px] border border-rose-200 bg-rose-50/70 flex flex-col items-center justify-center p-6 text-center gap-2">
        <AlertTriangle className="w-8 h-8 text-rose-500" />
        <p className="text-sm font-semibold text-rose-800">Invalid YouTube video ID</p>
        <p className="text-xs text-rose-600">Expected a valid 11-character YouTube identifier.</p>
      </div>
    );
  }

  const encoded = encodeURIComponent(trimmed);

  return (
    <div className="w-full h-full min-h-[400px] flex flex-col gap-2">
      <div className="w-full flex-1 min-h-[380px] rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-black flex items-center justify-center">
        <iframe
          className="w-full h-full"
          src={`https://www.youtube-nocookie.com/embed/${encoded}?autoplay=1&rel=0`}
          title="YouTube video player"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      </div>
      <div className="flex items-center justify-between px-3 py-1.5 text-xs text-slate-500">
        <span>If the embed shows unavailable, open directly on YouTube.</span>
        <a
          href={`https://www.youtube.com/watch?v=${encoded}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:text-indigo-700"
        >
          <ExternalLink className="w-3.5 h-3.5" /> Open on YouTube
        </a>
      </div>
    </div>
  );
}
