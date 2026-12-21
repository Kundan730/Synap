"use client";

import { useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  MonitorPlay,
  Play,
  Search,
  X,
} from "lucide-react";
import {
  extractYouTubeId,
  isValidYouTubeId,
  type YouTubeSearchResult,
} from "@/lib/youtube";

const QUICK_SEARCHES = [
  "3Blue1Brown Fourier transform",
  "MIT binary search visualization",
  "Veritasium quantum entanglement",
];

export default function VideoRenderer({
  videoId,
  videoTitle,
  videoChannel,
  loading = false,
  searchQuery = "",
  searchResults = [],
  searchError = "",
  onSearch,
  onSelectVideoId,
}: {
  videoId: string;
  videoTitle?: string;
  videoChannel?: string;
  loading?: boolean;
  searchQuery?: string;
  searchResults?: YouTubeSearchResult[];
  searchError?: string;
  onSearch?: (query: string) => void;
  onSelectVideoId?: (id: string, meta?: { title?: string; channel?: string }) => void;
}) {
  const [draft, setDraft] = useState("");
  const trimmed = (videoId || "").trim();
  const hasValidVideo = trimmed.length > 0 && isValidYouTubeId(trimmed);

  const submitDraft = () => {
    const value = draft.trim();
    if (!value) return;
    const directId = extractYouTubeId(value);
    if (directId) {
      onSelectVideoId?.(directId);
      setDraft("");
      return;
    }
    if (onSearch && value.length >= 2) {
      onSearch(value);
      setDraft("");
      return;
    }
    onSelectVideoId?.(value);
    setDraft("");
  };

  const renderSearchBar = (compact = false) => {
    if (!onSelectVideoId && !onSearch) return null;
    return (
      <div className={`flex items-center gap-2 ${compact ? "w-full" : "w-full max-w-lg"}`}>
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitDraft();
              }
            }}
            placeholder={
              onSearch
                ? "Search YouTube or paste a video link…"
                : "https://youtube.com/watch?v=..."
            }
            className="w-full h-9 pl-8 pr-8 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-900"
          />
          {draft && (
            <button
              type="button"
              onClick={() => setDraft("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={submitDraft}
          disabled={!draft.trim() || loading}
          className="h-9 px-3.5 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-black disabled:opacity-40 cursor-pointer shrink-0"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : extractYouTubeId(draft) ? (
            <Play className="w-3 h-3 fill-current" />
          ) : (
            <Search className="w-3 h-3" />
          )}
          {extractYouTubeId(draft) ? "Load" : onSearch ? "Search" : "Load"}
        </button>
      </div>
    );
  };

  if (loading && !hasValidVideo) {
    return (
      <div className="w-full h-full min-h-[400px] rounded-[22px] border border-slate-200/80 bg-slate-50/70 flex flex-col items-center justify-center p-8 text-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shadow-xs">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
        <div className="w-full max-w-xs space-y-2">
          <p className="text-sm font-semibold text-slate-900">
            Searching YouTube{searchQuery ? ` for “${searchQuery}”` : ""}…
          </p>
          <p className="text-xs text-slate-500">
            Finding an embeddable video to play directly here.
          </p>
          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden mt-2">
            <div className="synap-progress-bar h-full w-2/5 rounded-full bg-slate-900" />
          </div>
        </div>
      </div>
    );
  }

  if (!trimmed) {
    return (
      <div className="w-full h-full min-h-[400px] rounded-[22px] border border-slate-200/80 bg-slate-50/70 flex flex-col items-center justify-center p-8 text-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-600 shadow-xs">
          <MonitorPlay className="w-5 h-5" />
        </div>
        <div>
          <p className="text-sm font-semibold text-slate-900">Play any YouTube video</p>
          <p className="text-xs text-slate-500 mt-1 max-w-sm">
            Ask Synap by voice or chat to play a video, or search YouTube / paste a link below.
          </p>
        </div>
        {renderSearchBar(false)}
        {searchError && (
          <p className="text-xs text-rose-600 font-medium max-w-md">{searchError}</p>
        )}
        {onSearch && (
          <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-lg mt-1">
            {QUICK_SEARCHES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onSearch(preset)}
                className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:border-slate-300 transition-colors cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (!hasValidVideo) {
    return (
      <div className="w-full h-full min-h-[400px] rounded-[22px] border border-rose-200 bg-rose-50/70 flex flex-col items-center justify-center p-6 text-center gap-4">
        <AlertTriangle className="w-8 h-8 text-rose-500" />
        <div>
          <p className="text-sm font-semibold text-rose-800">Invalid YouTube video ID</p>
          <p className="text-xs text-rose-600 mt-1">
            Search by topic below or paste a valid YouTube link / 11-character ID.
          </p>
        </div>
        {renderSearchBar(false)}
        {onSelectVideoId && (
          <button
            type="button"
            onClick={() => onSelectVideoId("")}
            className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
          >
            Clear video
          </button>
        )}
      </div>
    );
  }

  const encoded = encodeURIComponent(trimmed);
  const activeMeta = searchResults.find((r) => r.videoId === trimmed);
  const displayTitle = videoTitle || activeMeta?.title || "";
  const displayChannel = videoChannel || activeMeta?.channel || "";

  return (
    <div className="w-full h-full min-h-[400px] flex flex-col gap-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2 shrink-0">
        {renderSearchBar(true)}
      </div>

      {searchError && (
        <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-700 shrink-0">
          {searchError}
        </div>
      )}

      <div className="relative w-full flex-1 min-h-[260px] rounded-[20px] overflow-hidden shadow-sm border border-slate-200 bg-black flex items-center justify-center">
        <iframe
          key={encoded}
          className="w-full h-full"
          src={`https://www.youtube-nocookie.com/embed/${encoded}?autoplay=1&rel=0`}
          title={displayTitle || "YouTube video player"}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
        {loading && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 px-3.5 py-1.5 rounded-full bg-slate-900/90 backdrop-blur-md text-white text-[11px] font-semibold inline-flex items-center gap-2 shadow-lg">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-300" />
            <span>Searching YouTube{searchQuery ? ` for “${searchQuery}”` : ""}…</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 px-2 py-0.5 text-xs text-slate-500 shrink-0 min-w-0">
        <div className="min-w-0 truncate">
          {displayTitle ? (
            <span className="font-semibold text-slate-800">{displayTitle}</span>
          ) : (
            <span>If the embed shows unavailable, open directly on YouTube.</span>
          )}
          {displayChannel && (
            <span className="text-slate-400 font-medium"> · {displayChannel}</span>
          )}
        </div>
        <a
          href={`https://www.youtube.com/watch?v=${encoded}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:text-indigo-700 shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" /> Open on YouTube
        </a>
      </div>

      {searchResults.length > 1 && onSelectVideoId && (
        <div className="flex gap-2 overflow-x-auto pb-1 shrink-0">
          {searchResults.map((item) => {
            const isActive = item.videoId === trimmed;
            return (
              <button
                key={item.videoId}
                type="button"
                onClick={() =>
                  onSelectVideoId(item.videoId, {
                    title: item.title,
                    channel: item.channel,
                  })
                }
                className={`group flex items-center gap-2.5 p-1.5 pr-3 rounded-xl border text-left transition-all cursor-pointer shrink-0 w-60 ${
                  isActive
                    ? "border-slate-900 bg-slate-50 shadow-xs"
                    : "border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                }`}
              >
                <div className="relative w-20 h-12 rounded-lg overflow-hidden bg-slate-200 shrink-0">
                  <Image
                    src={item.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(item.videoId)}/mqdefault.jpg`}
                    alt=""
                    width={160}
                    height={96}
                    unoptimized
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {item.duration && (
                    <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-white text-[9px] font-semibold tabular-nums">
                      {item.duration}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-slate-900 line-clamp-2 leading-tight">
                    {item.title}
                  </p>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">
                    {isActive ? "Playing · " : ""}
                    {item.channel}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
