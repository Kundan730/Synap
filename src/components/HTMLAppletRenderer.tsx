"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

function stripAppletFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("```")) return raw;
  const firstNewline = trimmed.indexOf("\n");
  if (firstNewline === -1) return raw;
  const body = trimmed.slice(firstNewline + 1);
  if (body.trimEnd().endsWith("```")) {
    const lastFence = body.lastIndexOf("```");
    return body.slice(0, lastFence).trim();
  }
  return body.trim();
}

export interface AppletRuntimeError {
  message: string;
  line?: number;
}

export default function HTMLAppletRenderer({
  htmlCode,
  onRuntimeError,
}: {
  htmlCode: string;
  onRuntimeError?: (err: AppletRuntimeError) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const onErrorRef = useRef(onRuntimeError);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    onErrorRef.current = onRuntimeError;
  }, [onRuntimeError]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!onErrorRef.current) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as
        | { source?: unknown; type?: unknown; message?: unknown; line?: unknown }
        | null;
      if (!data || data.source !== "synap-applet" || data.type !== "RUNTIME_ERROR") return;
      const message = typeof data.message === "string" ? data.message.trim() : "";
      if (!message) return;
      const line = typeof data.line === "number" && Number.isFinite(data.line) ? data.line : undefined;
      onErrorRef.current({ message: message.slice(0, 300), line });
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  const cleanHtml = useMemo(() => {
    if (!htmlCode) return "";
    return stripAppletFences(htmlCode);
  }, [htmlCode]);

  if (!cleanHtml) {
    return (
      <div
        style={{ width: "100%", height: "100%", minHeight: "500px" }}
        className="rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-black flex items-center justify-center"
      >
        <div className="text-white text-sm animate-pulse">Loading simulation...</div>
      </div>
    );
  }

  return (
    <div
      style={{ width: "100%", height: "100%", minHeight: "500px", position: "relative" }}
      className="group rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-black"
    >
      <button
        type="button"
        onClick={() => setReloadNonce((n) => n + 1)}
        title="Reset simulation"
        aria-label="Reset simulation"
        className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity absolute top-3 right-3 z-10 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 text-white text-[11px] font-semibold backdrop-blur-md border border-white/15 cursor-pointer"
      >
        <RotateCcw className="w-3 h-3" /> Reset
      </button>
      <iframe
        key={reloadNonce}
        ref={iframeRef}
        srcDoc={cleanHtml}
        sandbox="allow-scripts"
        style={{ width: "100%", height: "100%", minHeight: "500px", border: "none", display: "block" }}
        title="Interactive AI Applet"
      />
    </div>
  );
}
