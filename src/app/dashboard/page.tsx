"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import { authFetch, ensureAuthSession, type ClientAuthUser } from "@/lib/clientAuth";

interface SessionSummary {
  room: string;
  topic: string;
  uploadId?: string | null;
  messageCount: number;
  updatedAt: string;
  viewMode: string | null;
  titlePending?: boolean;
  thumbnail?: string | null;
  shareToken?: string | null;
}

interface LearnerProfile {
  preferredStyle: "concise" | "visual" | "socratic" | "deep";
  masteredConcepts: string[];
  weakSpots: string[];
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diff = now - then;
  const day = 24 * 60 * 60 * 1000;
  if (diff < day && new Date(then).toDateString() === new Date(now).toDateString()) return "Today";
  if (diff < 2 * day && new Date(then).toDateString() === new Date(now - day).toDateString()) {
    return "Yesterday";
  }
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const STYLE_OPTIONS: Array<{ key: LearnerProfile["preferredStyle"]; label: string }> = [
  { key: "visual", label: "Visual" },
  { key: "concise", label: "Concise" },
  { key: "socratic", label: "Socratic" },
  { key: "deep", label: "Deep" },
];

export default function DashboardPage() {
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const generateContextTitles = useCallback(async (rows: SessionSummary[], signal?: AbortSignal) => {
    const rooms = rows.filter((session) => session.titlePending).map((session) => session.room);
    if (rooms.length === 0) return;
    try {
      const response = await authFetch("/api/sessions/titles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rooms }),
        signal,
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        titles?: Array<{ room: string; title: string }>;
      };
      const titles = new Map((data.titles ?? []).map((item) => [item.room, item.title]));
      if (titles.size === 0) return;
      setSessions((current) =>
        current?.map((session) =>
          titles.has(session.room)
            ? { ...session, topic: titles.get(session.room) ?? session.topic, titlePending: false }
            : session
        ) ?? current
      );
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        console.warn("Could not generate contextual session titles", error);
      }
    }
  }, []);

  const [profile, setProfile] = useState<LearnerProfile>({
    preferredStyle: "visual",
    masteredConcepts: [],
    weakSpots: [],
  });

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    try {
      const currentUser = await ensureAuthSession();
      setUser(currentUser);

      const [sessRes, memRes] = await Promise.all([
        authFetch("/api/sessions?limit=20", { signal }),
        authFetch("/api/memory", { signal }),
      ]);

      if (!sessRes.ok) {
        throw new Error(`Could not load sessions (HTTP ${sessRes.status})`);
      }
      const sessJson = (await sessRes.json()) as {
        sessions?: SessionSummary[];
        nextCursor?: string | null;
      };
      setSessions(sessJson.sessions ?? []);
      setNextCursor(sessJson.nextCursor ?? null);
      void generateContextTitles(sessJson.sessions ?? [], signal);

      if (memRes.ok) {
        const memJson = (await memRes.json()) as { profile?: Partial<LearnerProfile> };
        if (memJson.profile) {
          setProfile({
            preferredStyle: memJson.profile.preferredStyle || "visual",
            masteredConcepts: memJson.profile.masteredConcepts ?? [],
            weakSpots: memJson.profile.weakSpots ?? [],
          });
        }
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setLoadError(e instanceof Error ? e.message : "Failed to load dashboard data");
      setSessions([]);
    }
  }, [generateContextTitles]);

  useEffect(() => {
    const ac = new AbortController();
    const timer = setTimeout(() => void loadAll(ac.signal), 0);
    const onAuth = () => void loadAll();
    window.addEventListener("synap-auth-change", onAuth);
    return () => {
      clearTimeout(timer);
      ac.abort();
      window.removeEventListener("synap-auth-change", onAuth);
    };
  }, [loadAll]);

  const loadMoreSessions = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await authFetch(
        `/api/sessions?limit=20&cursor=${encodeURIComponent(nextCursor)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        sessions?: SessionSummary[];
        nextCursor?: string | null;
      };
      setSessions((curr) => [...(curr ?? []), ...(data.sessions ?? [])]);
      setNextCursor(data.nextCursor ?? null);
      void generateContextTitles(data.sessions ?? []);
    } finally {
      setLoadingMore(false);
    }
  };

  const deleteSession = async (room: string) => {
    const prev = sessions;
    setSessions((curr) => (curr ? curr.filter((s) => s.room !== room) : curr));
    try {
      const res = await authFetch(`/api/session?room=${encodeURIComponent(room)}`, {
        method: "DELETE",
      });
      if (!res.ok) setSessions(prev);
    } catch {
      setSessions(prev);
    }
  };

  const updateStyle = async (style: LearnerProfile["preferredStyle"]) => {
    setProfile((p) => ({ ...p, preferredStyle: style }));
    await authFetch("/api/memory", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferredStyle: style }),
    }).catch(() => {});
  };

  const removeWeakSpot = async (spot: string) => {
    setProfile((p) => ({ ...p, weakSpots: p.weakSpots.filter((w) => w !== spot) }));
    await authFetch("/api/memory", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ removeWeakSpot: spot }),
    }).catch(() => {});
  };

  const totalSessions = sessions?.length ?? 0;
  const totalMessages = sessions?.reduce((sum, s) => sum + s.messageCount, 0) ?? 0;
  const avgMessages = totalSessions ? Math.round(totalMessages / totalSessions) : 0;
  const boardPreviewCount = sessions?.filter((s) => Boolean(s.thumbnail)).length ?? 0;
  const sharedCount = sessions?.filter((s) => Boolean(s.shareToken)).length ?? 0;
  const displayName = user && !user.guest ? user.name : null;

  return (
    <div className="min-h-screen bg-[#fafafa] text-slate-950">
      <Navbar />
      <main className="pt-[108px] pb-20">
        <div className="container max-w-6xl space-y-8">
          {/* Editorial header — no duplicate Start Session button (lives once in Navbar) */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200/80 pb-6">
            <div>
              <h1 className="text-3xl font-bold tracking-[-0.03em] text-slate-950">
                {displayName ? `${displayName}'s workspace` : "Workspace"}
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                {totalSessions} saved session{totalSessions === 1 ? "" : "s"} · {totalMessages}{" "}
                messages · {boardPreviewCount} board preview{boardPreviewCount === 1 ? "" : "s"}
              </p>
            </div>
            <Link
              href="/analytics"
              className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-950 no-underline transition-colors"
            >
              Open analytics
              <ChevronRight className="w-4 h-4" />
            </Link>
          </div>

          {loadError && (
            <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          )}

          {/* Hairline monochrome KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
            {[
              { label: "Sessions", value: String(totalSessions), sub: "saved rooms" },
              { label: "Messages", value: String(totalMessages), sub: "across rooms" },
              { label: "Avg depth", value: String(avgMessages), sub: "msgs / session" },
              {
                label: "Shared",
                value: String(sharedCount),
                sub: `${boardPreviewCount} with boards`,
                accent: sharedCount > 0,
              },
            ].map((item) => (
              <div key={item.label} className="bg-white px-6 py-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {item.label}
                </div>
                <div
                  className={`mt-2 text-3xl font-bold tracking-tight tabular-nums ${
                    item.accent ? "text-indigo-700" : "text-slate-950"
                  }`}
                >
                  {item.value}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{item.sub}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
            {/* Sessions ledger */}
            <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950">Recent sessions</h2>
                <span className="text-[11px] font-mono text-slate-400">
                  {sessions ? `${sessions.length} loaded` : "…"}
                </span>
              </div>

              {sessions === null && (
                <div className="flex items-center justify-center py-14">
                  <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                </div>
              )}

              {sessions && sessions.length === 0 && (
                <div className="text-center py-14 px-6">
                  <p className="text-sm text-slate-500 mb-3">No saved sessions yet.</p>
                  <Link
                    href="/session"
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-950 underline underline-offset-4 hover:text-indigo-700"
                  >
                    Start your first session <ArrowUpRight className="w-4 h-4" />
                  </Link>
                </div>
              )}

              {sessions && sessions.length > 0 && (
                <div className="divide-y divide-slate-100">
                  {sessions.map((s) => {
                    const rejoinUrl = `/session?room=${encodeURIComponent(s.room)}&rejoin=true${
                      s.uploadId ? `&uploadId=${encodeURIComponent(s.uploadId)}` : ""
                    }`;
                    return (
                      <div
                        key={s.room}
                        className="group flex items-center gap-3 px-6 py-4 hover:bg-slate-50/80 transition-colors"
                      >
                        <Link
                          href={rejoinUrl}
                          className="flex-1 min-w-0 flex items-center gap-4 no-underline"
                        >
                          <div className="hidden sm:flex w-20 h-[50px] shrink-0 rounded-lg border border-slate-200/80 bg-slate-50 overflow-hidden items-center justify-center">
                            {s.thumbnail && /^data:image\/(jpeg|png|webp);base64,/i.test(s.thumbnail) ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={s.thumbnail}
                                alt=""
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="text-[10px] font-mono uppercase tracking-wide text-slate-400">
                                {(s.viewMode || "board").slice(0, 5)}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[14px] font-semibold text-slate-950 truncate">
                                {s.topic}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[10px] font-mono uppercase tracking-wide text-slate-600 shrink-0">
                                {s.viewMode || "teach"}
                              </span>
                              {s.shareToken && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-indigo-50 text-[10px] font-semibold text-indigo-700 shrink-0">
                                  <Link2 className="w-2.5 h-2.5" /> Shared
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                              <span>{formatRelative(s.updatedAt)}</span>
                              <span className="text-slate-300">·</span>
                              <span className="tabular-nums">{s.messageCount} messages</span>
                              <span className="text-slate-300 hidden md:inline">·</span>
                              <span className="font-mono text-[11px] text-slate-400 truncate hidden md:inline">
                                {s.room}
                              </span>
                            </div>
                          </div>
                          <span className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-slate-400 group-hover:text-slate-950 transition-colors shrink-0">
                            Resume <ArrowUpRight className="w-3.5 h-3.5" />
                          </span>
                        </Link>
                        {s.shareToken && (
                          <Link
                            href={`/share/${encodeURIComponent(s.shareToken)}`}
                            className="p-2 rounded-lg text-indigo-500 hover:text-indigo-700 hover:bg-indigo-50 transition-colors shrink-0"
                            aria-label={`Open shared view for ${s.topic}`}
                            title="Open read-only share link"
                          >
                            <Link2 className="w-4 h-4" />
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteSession(s.room)}
                          className="p-2 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                          aria-label={`Delete session ${s.topic}`}
                          title="Delete session"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {nextCursor && (
                <div className="px-6 py-3 border-t border-slate-100 bg-slate-50/50">
                  <button
                    type="button"
                    onClick={() => void loadMoreSessions()}
                    disabled={loadingMore}
                    className="w-full py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                  >
                    {loadingMore ? "Loading…" : "Load older sessions"}
                  </button>
                </div>
              )}
            </section>

            {/* Right rail */}
            <div className="space-y-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-950">Teaching style</h2>
                  <p className="text-[11.5px] text-slate-500 mt-0.5">
                    Applied automatically at the start of every session.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                  {STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => void updateStyle(opt.key)}
                      className={`py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                        profile.preferredStyle === opt.key
                          ? "bg-white text-slate-950 shadow-xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {profile.weakSpots.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-[11px] font-medium text-slate-500">
                      Flagged focus areas
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {profile.weakSpots.map((spot) => (
                        <span
                          key={spot}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium"
                        >
                          {spot}
                          <button
                            type="button"
                            onClick={() => void removeWeakSpot(spot)}
                            className="hover:text-amber-950 cursor-pointer"
                            aria-label={`Remove focus area ${spot}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
