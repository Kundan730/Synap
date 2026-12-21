import Link from "next/link";
import { notFound } from "next/navigation";
import { query } from "@/lib/db";
import MathMarkdown from "@/components/MathMarkdown";
import SharePrintButton from "@/components/SharePrintButton";
import Logo from "@/components/Logo";

export const dynamic = "force-dynamic";

function isSafeShareToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{16,48}$/.test(token);
}

export default async function SharedSessionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!isSafeShareToken(token)) notFound();

  const res = await query<{
    topic: string;
    view_mode: string;
    thumbnail: string | null;
    state: Record<string, unknown> | null;
    updated_at: Date;
  }>(
    `SELECT topic, view_mode, thumbnail, state, updated_at
     FROM sessions WHERE share_token = $1 LIMIT 1`,
    [token]
  );

  const row = res.rows[0];
  if (!row) notFound();

  const s = row.state ?? {};
  const notesMd = typeof s.notesMd === "string" ? s.notesMd : "";
  const summaryMd = typeof s.summaryMd === "string" ? s.summaryMd : "";
  const mermaidCode = typeof s.mermaidCode === "string" ? s.mermaidCode : "";
  const desmosEquations = Array.isArray(s.desmosEquations)
    ? s.desmosEquations.filter((e): e is string => typeof e === "string")
    : [];
  const geogebraCommands = Array.isArray(s.geogebraCommands)
    ? s.geogebraCommands.filter((e): e is string => typeof e === "string")
    : [];
  const sandboxLang = typeof s.sandboxLang === "string" ? s.sandboxLang : "react";
  const sandboxCode = typeof s.sandboxCode === "string" ? s.sandboxCode : "";
  const safeThumb =
    row.thumbnail && /^data:image\/(jpeg|png|webp);base64,/i.test(row.thumbnail)
      ? row.thumbnail
      : undefined;

  return (
    <div className="min-h-screen bg-[#fafafa] text-slate-950">
      <header className="sticky top-0 z-10 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="max-w-4xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 no-underline text-slate-950">
            <Logo size="sm" iconOnly />
            <span className="text-sm font-bold tracking-tight">Synap</span>
            <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
              Read-only
            </span>
          </Link>
          <SharePrintButton
            pack={{
              topic: row.topic,
              room: "shared",
              notesMd,
              summaryMd,
              teachSnapshotDataUrl: safeThumb,
              mermaidCode: mermaidCode || undefined,
              desmosEquations: desmosEquations.length ? desmosEquations : undefined,
              geogebraCommands: geogebraCommands.length ? geogebraCommands : undefined,
              sandboxLang,
              sandboxCode: sandboxCode || undefined,
            }}
          />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10 space-y-8">
        <div className="space-y-1.5 border-b border-slate-200 pb-6">
          <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400">
            Shared study snapshot · {new Date(row.updated_at).toLocaleDateString()}
          </p>
          <h1 className="text-3xl font-bold tracking-[-0.03em] text-slate-950">{row.topic}</h1>
        </div>

        {safeThumb && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
              Whiteboard Preview
            </h2>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={safeThumb}
              alt={`${row.topic} whiteboard preview`}
              className="w-full rounded-xl border border-slate-100 bg-white"
            />
          </section>
        )}

        {summaryMd && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Session Summary</h2>
            <div className="prose prose-sm max-w-none text-slate-800">
              <MathMarkdown>{summaryMd}</MathMarkdown>
            </div>
          </section>
        )}

        {notesMd && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Session Notes</h2>
            <div className="prose prose-sm max-w-none text-slate-800">
              <MathMarkdown>{notesMd}</MathMarkdown>
            </div>
          </section>
        )}

        {desmosEquations.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Equations</h2>
            <ul className="space-y-1.5 text-sm font-mono text-slate-700 list-disc pl-5">
              {desmosEquations.map((eq, idx) => (
                <li key={idx}>{eq}</li>
              ))}
            </ul>
          </section>
        )}

        {mermaidCode && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Diagram Source</h2>
            <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto">
              {mermaidCode}
            </pre>
          </section>
        )}

        {sandboxCode && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-3">
              Code Sandbox ({sandboxLang})
            </h2>
            <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto">
              {sandboxCode}
            </pre>
          </section>
        )}

        {!safeThumb && !summaryMd && !notesMd && !mermaidCode && !sandboxCode && !desmosEquations.length && (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            This shared session has no saved notes or whiteboard visuals yet.
          </div>
        )}
      </main>
    </div>
  );
}
