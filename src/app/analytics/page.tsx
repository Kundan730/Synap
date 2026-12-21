"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import Navbar from "@/components/Navbar";
import { authFetch } from "@/lib/clientAuth";
import {
  computeStudyAnalytics,
  type AnalyticsFlashcardSummary,
  type AnalyticsSessionSummary,
} from "@/lib/analytics";

interface SessionRow extends AnalyticsSessionSummary {
  topic: string;
}

const MODE_COLORS: Record<string, string> = {
  teach: "#4f46e5",
  code: "#0f172a",
  html: "#312e81",
  mermaid: "#6366f1",
  desmos: "#0284c7",
  geogebra: "#0d9488",
  manim: "#7c3aed",
  drawing: "#d97706",
  quiz: "#059669",
  video: "#e11d48",
};

function topicFrequency(sessions: SessionRow[]): Array<{ name: string; count: number }> {
  const map = new Map<string, number>();
  for (const s of sessions) {
    const key = s.topic.trim().slice(0, 36) || "General Learning";
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
}

export default function AnalyticsPage() {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [flashcards, setFlashcards] = useState<AnalyticsFlashcardSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<"sessions" | "messages">("messages");

  const loadData = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    try {
      const [sRes, fRes] = await Promise.all([
        authFetch("/api/sessions?limit=100", { signal }),
        authFetch("/api/flashcards", { signal }),
      ]);
      if (!sRes.ok) throw new Error(`Could not load sessions (HTTP ${sRes.status})`);
      const sJson = (await sRes.json()) as { sessions?: SessionRow[] };
      setSessions(sJson.sessions ?? []);

      if (fRes.ok) {
        const fJson = (await fRes.json()) as { cards?: AnalyticsFlashcardSummary[] };
        setFlashcards(fJson.cards ?? []);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setLoadError(e instanceof Error ? e.message : "Failed to load analytics");
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    const timer = setTimeout(() => void loadData(ac.signal), 0);
    const onAuth = () => void loadData();
    window.addEventListener("synap-auth-change", onAuth);
    return () => {
      clearTimeout(timer);
      ac.abort();
      window.removeEventListener("synap-auth-change", onAuth);
    };
  }, [loadData]);

  const stats = useMemo(
    () => (sessions ? computeStudyAnalytics(sessions, flashcards) : null),
    [sessions, flashcards]
  );
  const topics = useMemo(() => (sessions ? topicFrequency(sessions) : []), [sessions]);

  const thisWeekSessions = stats ? stats.weekly.reduce((sum, d) => sum + d.sessions, 0) : 0;
  const thisWeekMessages = stats ? stats.weekly.reduce((sum, d) => sum + d.messages, 0) : 0;
  const avgMessagesPerSession = thisWeekSessions
    ? Math.round(thisWeekMessages / thisWeekSessions)
    : 0;

  const overallScore =
    sessions && sessions.length > 0
      ? Math.min(
          100,
          Math.round(
            (sessions.reduce((a, s) => a + Math.min(s.messageCount, 50), 0) / sessions.length) * 2
          )
        )
      : 0;

  const maxTopicCount = topics[0]?.count || 1;
  const ringRadius = 56;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - overallScore / 100);

  if (sessions === null || !stats) {
    return (
      <div className="min-h-screen bg-[#fafafa]">
        <Navbar />
        <main className="pt-[108px] pb-16 flex items-center justify-center min-h-[70vh]">
          <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fafafa] text-slate-950">
      <Navbar />
      <main className="pt-[108px] pb-20">
        <div className="container max-w-6xl space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200/80 pb-6">
            <div>
              <h1 className="text-3xl font-bold tracking-[-0.03em] text-slate-950">Analytics</h1>
              <p className="text-sm text-slate-500 mt-1">
                Computed from your last {sessions.length} session{sessions.length === 1 ? "" : "s"}{" "}
                (up to 100) and {stats.flashcardStats.total} flashcards.
              </p>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-950 no-underline transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to workspace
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
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          )}

          {/* Top Editorial Bento Row */}
          <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr_290px] gap-5">
            {/* Dark Engagement Gauge Card — custom SVG ring, zero overlapping text */}
            <div className="rounded-2xl bg-slate-950 text-white p-6 flex flex-col items-center justify-between">
              <div className="w-full flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Engagement
                </span>
                <span className="text-[10px] font-mono text-slate-500">0–100</span>
              </div>

              <div className="relative w-[144px] h-[144px] my-4 flex items-center justify-center">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 140 140" aria-label={`Engagement score ${overallScore}%`}>
                  <circle
                    cx="70"
                    cy="70"
                    r={ringRadius}
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="12"
                  />
                  <circle
                    cx="70"
                    cy="70"
                    r={ringRadius}
                    fill="none"
                    stroke="#818cf8"
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.16, 1, 0.3, 1)" }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-3xl font-bold tracking-tight tabular-nums leading-none">
                    {overallScore}%
                  </span>
                  <span className="text-[10px] text-slate-400 mt-1">depth index</span>
                </div>
              </div>

              <p className="text-[11px] text-slate-400 text-center leading-relaxed">
                Scaled from average messages per session (cap: 50).
              </p>
            </div>

            {/* 2x2 Hairline Metrics */}
            <div className="grid grid-cols-2 gap-px bg-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
              {[
                { label: "Sessions (7d)", value: String(thisWeekSessions), note: "completed or active" },
                { label: "Messages (7d)", value: String(thisWeekMessages), note: "voice + text turns" },
                { label: "Avg / session", value: String(avgMessagesPerSession), note: "messages this week" },
                { label: "Active days", value: String(stats.activeDays), note: "in loaded history" },
              ].map((m) => (
                <div key={m.label} className="bg-white p-6 flex flex-col justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {m.label}
                  </span>
                  <div>
                    <div className="text-4xl font-bold tracking-tight text-slate-950 tabular-nums mt-4">
                      {m.value}
                    </div>
                    <div className="text-xs text-slate-500 mt-1">{m.note}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* 7-day Streak Matrix */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Streak
                </span>
                <span className="text-[11px] font-mono text-slate-400">Local TZ</span>
              </div>

              <div className="my-4">
                <div className="flex items-baseline gap-2">
                  <span className="text-5xl font-bold tracking-tight text-slate-950 tabular-nums">
                    {stats.streakDays}
                  </span>
                  <span className="text-sm font-medium text-slate-500">
                    {stats.streakDays === 1 ? "day" : "days"}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  Consecutive study days ending today or yesterday.
                </p>
              </div>

              <div className="grid grid-cols-7 gap-1.5 pt-4 border-t border-slate-100">
                {stats.weekly.map((d) => {
                  const active = d.sessions > 0;
                  return (
                    <div key={d.dateKey} className="flex flex-col items-center gap-1.5">
                      <span
                        className={`w-full aspect-square rounded-md border flex items-center justify-center text-[10px] font-mono font-semibold ${
                          active
                            ? "bg-slate-950 border-slate-950 text-white"
                            : "bg-slate-50 border-slate-200 text-slate-300"
                        }`}
                        title={`${d.dateKey}: ${d.sessions} sessions, ${d.messages} messages`}
                      >
                        {active ? d.sessions : "·"}
                      </span>
                      <span className="text-[10px] text-slate-400">{d.day[0]}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Activity Chart + Mode Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-5">
            <section className="rounded-2xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between gap-3 mb-6">
                <div>
                  <h2 className="text-sm font-semibold text-slate-950">7-day activity</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Daily volume bucketed in your browser timezone.
                  </p>
                </div>
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100">
                  {(["messages", "sessions"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setChartMetric(m)}
                      className={`px-3 py-1 rounded-md text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                        chartMetric === m
                          ? "bg-white text-slate-950 shadow-xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="w-full h-[250px] min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={stats.weekly} barCategoryGap="28%">
                    <CartesianGrid vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 12, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 12, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                      width={32}
                    />
                    <Tooltip
                      cursor={{ fill: "rgba(15,23,42,0.04)" }}
                      contentStyle={{
                        borderRadius: 10,
                        border: "1px solid #e2e8f0",
                        fontSize: 12,
                        boxShadow: "0 8px 24px rgba(15,23,42,0.08)",
                      }}
                    />
                    <Bar
                      dataKey={chartMetric}
                      fill={chartMetric === "messages" ? "#0f172a" : "#312e81"}
                      radius={[8, 8, 2, 2]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Stacked Whiteboard Mode Mix */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-950">Whiteboard tool mix</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Modes triggered across your sessions.
                </p>

                {stats.modeBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-400 mt-8">No whiteboard activity recorded yet.</p>
                ) : (
                  <>
                    <div className="h-3.5 rounded-full overflow-hidden flex gap-0.5 mt-6 bg-slate-100">
                      {stats.modeBreakdown.map((t) => (
                        <div
                          key={t.mode}
                          style={{
                            width: `${Math.max(4, t.pct)}%`,
                            background: MODE_COLORS[t.mode] || "#64748b",
                          }}
                          title={`${t.mode}: ${t.pct}%`}
                        />
                      ))}
                    </div>

                    <div className="mt-5 divide-y divide-slate-100">
                      {stats.modeBreakdown.map((t) => (
                        <div key={t.mode} className="flex items-center justify-between py-2.5 text-xs">
                          <span className="inline-flex items-center gap-2 font-medium text-slate-800 capitalize">
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ background: MODE_COLORS[t.mode] || "#64748b" }}
                            />
                            {t.mode}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {t.pct}% · {t.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>

          {/* Retention & Topics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-950">Spaced-repetition retention</h2>
                  <p className="text-xs text-slate-500 mt-0.5">SM-2 flashcard review accuracy.</p>
                </div>
                <span className="text-2xl font-bold tabular-nums text-slate-950">
                  {stats.flashcardStats.retentionPct}%
                </span>
              </div>

              <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-slate-950 transition-all duration-500"
                  style={{ width: `${stats.flashcardStats.retentionPct}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <div className="text-[11px] text-slate-400 font-medium">Total</div>
                  <div className="text-xl font-bold tabular-nums text-slate-950 mt-0.5">
                    {stats.flashcardStats.total}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400 font-medium">Due now</div>
                  <div className="text-xl font-bold tabular-nums text-indigo-700 mt-0.5">
                    {stats.flashcardStats.dueNow}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400 font-medium">Mastered</div>
                  <div className="text-xl font-bold tabular-nums text-emerald-700 mt-0.5">
                    {stats.flashcardStats.mastered}
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="text-sm font-semibold text-slate-950 mb-4">Top topics</h2>
              {topics.length === 0 ? (
                <p className="text-xs text-slate-400 py-6">No topics recorded yet.</p>
              ) : (
                <div className="space-y-3">
                  {topics.map((t, idx) => (
                    <div key={t.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-3">
                        <span className="truncate font-medium text-slate-800">
                          <span className="font-mono text-slate-400 mr-2">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          {t.name}
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">
                          {t.count}×
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-indigo-900"
                          style={{ width: `${Math.round((t.count / maxTopicCount) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
