"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

const DESMOS_API_KEY =
  process.env.NEXT_PUBLIC_DESMOS_API_KEY || "dcb31709b452b1cf9dc26972add0fda6";
const DESMOS_SRC = `https://www.desmos.com/api/v1.8/calculator.js?apiKey=${encodeURIComponent(DESMOS_API_KEY)}`;

let desmosLoader: Promise<void> | null = null;

function ensureDesmosLoaded(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Desmos) return Promise.resolve();
  if (desmosLoader) return desmosLoader;

  desmosLoader = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${DESMOS_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          desmosLoader = null;
          existing.remove();
          reject(new Error("Desmos script failed to load"));
        },
        { once: true }
      );
      return;
    }
    const script = document.createElement("script");
    script.src = DESMOS_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      desmosLoader = null;
      script.remove();
      reject(new Error("Desmos script failed to load"));
    };
    document.body.appendChild(script);
  });

  return desmosLoader;
}

function normalizeLatexList(list: string[]): string[] {
  return list.map((e) => e.replace(/\s+/g, " ").trim()).filter(Boolean);
}

type DesmosCalculator = {
  setBlank: () => void;
  setExpression: (expr: { id: string; latex: string }) => void;
  getExpressions?: () => Array<{ latex?: string }>;
  observeEvent?: (eventName: string, cb: () => void) => void;
  destroy: () => void;
};

export default function DesmosRenderer({
  equations,
  onExpressionsChange,
}: {
  equations: string[];
  onExpressionsChange?: (exprs: string[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const calculatorRef = useRef<DesmosCalculator | null>(null);
  const onChangeRef = useRef(onExpressionsChange);
  const lastEmittedRef = useRef<string>("");
  const lastAppliedRef = useRef<string>("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");

  useEffect(() => {
    onChangeRef.current = onExpressionsChange;
  }, [onExpressionsChange]);

  useEffect(() => {
    let cancelled = false;

    ensureDesmosLoaded()
      .then(() => {
        if (cancelled || !containerRef.current || !window.Desmos) return;

        if (!calculatorRef.current) {
          const calc = window.Desmos.GraphingCalculator(containerRef.current, {
            expressions: true,
            settingsMenu: false,
            zoomButtons: true,
          });
          calc.observeEvent?.("change", () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            debounceRef.current = setTimeout(() => {
              const list = normalizeLatexList(
                (calc.getExpressions?.() ?? []).map((e) =>
                  typeof e.latex === "string" ? e.latex : ""
                )
              );
              const sig = JSON.stringify(list);
              if (sig !== lastEmittedRef.current) {
                lastEmittedRef.current = sig;
                lastAppliedRef.current = sig;
                onChangeRef.current?.(list);
              }
            }, 600);
          });
          calculatorRef.current = calc;
        }

        const calc = calculatorRef.current;
        if (!calc) return;
        const normalized = normalizeLatexList(equations);
        const sig = JSON.stringify(normalized);
        if (sig !== lastAppliedRef.current) {
          lastEmittedRef.current = sig;
          lastAppliedRef.current = sig;
          calc.setBlank();
          normalized.forEach((eq, index) => {
            calc.setExpression({ id: `graph-${index}`, latex: eq });
          });
        }
        setStatus("ready");
      })
      .catch((err) => {
        console.warn(err);
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Could not load Desmos calculator");
          setStatus("error");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [equations]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      calculatorRef.current?.destroy?.();
      calculatorRef.current = null;
      lastAppliedRef.current = "";
    };
  }, []);

  return (
    <div className="relative w-full h-full min-h-[400px] rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-white">
      <div ref={containerRef} className="w-full h-full min-h-[400px]" />
      {status === "loading" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/90 gap-2 text-slate-500 text-xs font-medium pointer-events-none">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
          Loading Desmos graphing calculator…
        </div>
      )}
      {status === "error" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-rose-50/95 p-6 text-center gap-2">
          <AlertTriangle className="w-8 h-8 text-rose-500" />
          <p className="text-sm font-semibold text-rose-800">Desmos failed to load</p>
          <p className="text-xs text-rose-600 max-w-sm">{errorMsg}</p>
        </div>
      )}
    </div>
  );
}

declare global {
  interface Window {
    Desmos?: {
      GraphingCalculator: (
        el: HTMLElement,
        opts: Record<string, unknown>
      ) => DesmosCalculator;
    };
  }
}
