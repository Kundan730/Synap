"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

declare global {
  interface Window {
    GGBApplet?: new (params: Record<string, unknown>, html5: boolean) => {
      inject: (id: string) => void;
    };
  }
}

const GGB_SCRIPT_SRC = "https://www.geogebra.org/apps/deployggb.js";
let ggbLoader: Promise<void> | null = null;

function ensureGeoGebraLoaded(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.GGBApplet) return Promise.resolve();
  if (ggbLoader) return ggbLoader;

  ggbLoader = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GGB_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          ggbLoader = null;
          existing.remove();
          reject(new Error("GeoGebra script failed to load"));
        },
        { once: true }
      );
      return;
    }
    const s = document.createElement("script");
    s.src = GGB_SCRIPT_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      ggbLoader = null;
      s.remove();
      reject(new Error("GeoGebra script failed to load"));
    };
    document.body.appendChild(s);
  });

  return ggbLoader;
}

type GeoGebraApi = {
  evalCommand: (cmd: string) => boolean;
  reset?: () => void;
  setSize?: (width: number, height: number) => void;
  setErrorDialogsActive?: (active: boolean) => void;
};

function normalizeGeoGebraCommand(rawCmd: string): string {
  const cmd = rawCmd.trim();
  if (!cmd) return cmd;
  return cmd
    .replace(/\bCircumCircle\s*\(/gi, "Circle(")
    .replace(/\bInCircle\s*\(/gi, "Incircle(")
    .replace(/\bMidPoint\s*\(/gi, "Midpoint(")
    .replace(/\bCircum[Cc]enter\s*\(([^)]+)\)/g, "TriangleCenter($1, 2)")
    .replace(/\bCentroid\s*\(([^)]+)\)/g, "TriangleCenter($1, 4)")
    .replace(/\bOrthocenter\s*\(([^)]+)\)/g, "TriangleCenter($1, 3)")
    .replace(/\bIncenter\s*\(([^)]+)\)/g, "TriangleCenter($1, 1)");
}

export default function GeoGebraRenderer({
  commands,
  appName = "geometry",
  onCommandError,
}: {
  commands: string[];
  appName?: "graphing" | "geometry" | "3d" | "classic" | "scientific";
  onCommandError?: (failedCommands: string[]) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<GeoGebraApi | null>(null);
  const mountedAppRef = useRef<string | null>(null);
  const onCommandErrorRef = useRef(onCommandError);
  useEffect(() => {
    onCommandErrorRef.current = onCommandError;
  }, [onCommandError]);
  const reactId = useId().replace(/:/g, "");
  const containerId = `ggb-${reactId}`;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    const el = containerRef.current;
    if (!el) return;

    const runCommands = (api: GeoGebraApi) => {
      try {
        api.setErrorDialogsActive?.(false);
        api.reset?.();
      } catch {
        // ignore if unsupported
      }
      const failed: string[] = [];
      for (const rawCmd of commands) {
        const cmd = normalizeGeoGebraCommand(rawCmd);
        if (!cmd) continue;
        try {
          const ok = api.evalCommand(cmd);
          if (ok === false) failed.push(cmd);
        } catch (e) {
          failed.push(cmd);
          console.warn("GeoGebra command failed:", cmd, e);
        }
      }
      if (failed.length > 0) {
        onCommandErrorRef.current?.(failed.slice(0, 6));
      }
    };

    ensureGeoGebraLoaded()
      .then(() => {
        if (cancelled || !window.GGBApplet || !containerRef.current) return;

        if (apiRef.current && mountedAppRef.current === appName) {
          runCommands(apiRef.current);
          setStatus("ready");
          return;
        }

        // Clear any previously mounted GeoGebra DOM before switching appName.
        containerRef.current.innerHTML = "";
        apiRef.current = null;
        mountedAppRef.current = null;

        const rect = wrapperRef.current?.getBoundingClientRect() ?? containerRef.current.getBoundingClientRect();
        const width = Math.max(420, Math.floor(rect.width) || 800);
        const height = Math.max(420, Math.floor(rect.height) || 520);

        const params = {
          appName,
          width,
          height,
          showToolBar: true,
          showAlgebraInput: true,
          showMenuBar: false,
          appletOnLoad: (api: GeoGebraApi) => {
            if (cancelled) return;
            apiRef.current = api;
            mountedAppRef.current = appName;
            runCommands(api);
            setStatus("ready");
          },
        };

        const applet = new window.GGBApplet(params, true);
        applet.inject(containerId);
      })
      .catch((err) => {
        console.warn(err);
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Could not load GeoGebra");
          setStatus("error");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [commands, appName, containerId]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !apiRef.current?.setSize) return;
      const w = Math.max(360, Math.floor(entry.contentRect.width));
      const h = Math.max(400, Math.floor(entry.contentRect.height));
      try {
        apiRef.current.setSize(w, h);
      } catch {
        // ignore transient resize errors
      }
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      apiRef.current = null;
      mountedAppRef.current = null;
      if (el) el.innerHTML = "";
    };
  }, []);

  return (
    <div
      ref={wrapperRef}
      className="relative w-full h-full min-h-[500px] rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-white"
    >
      <div id={containerId} ref={containerRef} className="w-full h-full min-h-[500px]" />
      {status === "loading" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/90 gap-2 text-slate-500 text-xs font-medium pointer-events-none">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
          Loading GeoGebra {appName} workspace…
        </div>
      )}
      {status === "error" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-rose-50/95 p-6 text-center gap-2">
          <AlertTriangle className="w-8 h-8 text-rose-500" />
          <p className="text-sm font-semibold text-rose-800">GeoGebra failed to load</p>
          <p className="text-xs text-rose-600 max-w-sm">{errorMsg}</p>
        </div>
      )}
    </div>
  );
}
