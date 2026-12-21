"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ClipboardPaste,
  Code2,
  Copy,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { sanitizeMermaidCode } from "@/lib/mermaidSanitize";

interface MermaidRendererProps {
  code: string;
  className?: string;
  onRenderError?: (error: string, code: string) => void;
  onCodeChange?: (nextCode: string) => void;
}

type MermaidModule = (typeof import("mermaid"))["default"];
let mermaidPromise: Promise<MermaidModule> | null = null;

function getInitializedMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => {
      const mermaid = mod.default;
      mermaid.initialize({
        startOnLoad: false,
        suppressErrorRendering: true,
        theme: "default",
        themeVariables: {
          primaryColor: "#ede9fe",
          primaryTextColor: "#4f46e5",
          primaryBorderColor: "#a78bfa",
          lineColor: "#8b5cf6",
          secondaryColor: "#f0fdf4",
          tertiaryColor: "#e0f2fe",
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: "14px",
        },
        flowchart: { useMaxWidth: false, htmlLabels: false, curve: "basis" },
        securityLevel: "strict",
      });
      return mermaid;
    });
  }
  return mermaidPromise;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeLabelText(s: string): string {
  return s.replace(/"/g, "'").replace(/\r?\n/g, " ").trim();
}

function replaceMermaidNodeLabel(code: string, oldLabel: string, newLabel: string): string {
  const safeOld = oldLabel.trim();
  const safeNew = sanitizeLabelText(newLabel);
  if (!safeOld || !safeNew) return code;
  // Replace quoted occurrences first, then bracketed unquoted labels.
  const quotedRe = new RegExp(`"${escapeRegExp(safeOld)}"`, "g");
  if (quotedRe.test(code)) {
    return code.replace(quotedRe, `"${safeNew}"`);
  }
  const bracketRe = new RegExp(`(\\[|\\(|\\{)${escapeRegExp(safeOld)}(\\]|\\)|\\})`, "g");
  if (bracketRe.test(code)) {
    return code.replace(bracketRe, `$1"${safeNew}"$2`);
  }
  return code;
}

function appendMermaidNode(code: string, label: string, fromNodeId?: string): string {
  const clean = sanitizeLabelText(label) || "New Node";
  const base = code.trim() || "flowchart LR";
  const existingIds = new Set<string>();
  const re = /\b([A-Za-z][A-Za-z0-9_]*)\s*(?:\[|\(|\{)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(base)) !== null) existingIds.add(m[1]);
  let n = existingIds.size + 1;
  while (existingIds.has(`N${n}`)) n += 1;
  const newId = `N${n}`;
  if (fromNodeId && /^[A-Za-z][A-Za-z0-9_]*$/.test(fromNodeId)) {
    return `${base}\n    ${fromNodeId} --> ${newId}["${clean}"]`;
  }
  return `${base}\n    ${newId}["${clean}"]`;
}

function removeMermaidNode(code: string, nodeId: string, label: string): string {
  const idMatch = nodeId.trim();
  const lines = code.split("\n");
  const filtered = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed || /^(?:flowchart|graph|sequenceDiagram|stateDiagram|classDiagram|erDiagram)\b/.test(trimmed)) {
      return true;
    }
    if (idMatch && /^[A-Za-z][A-Za-z0-9_]*$/.test(idMatch)) {
      if (new RegExp(`\\b${escapeRegExp(idMatch)}\\b`).test(trimmed)) return false;
    }
    if (label && trimmed.includes(`"${label}"`)) return false;
    return true;
  });
  return filtered.join("\n");
}

function extractNodeIdFromDom(el: Element): string {
  const raw = el.getAttribute("data-id") || el.getAttribute("id") || "";
  // Mermaid flowchart SVG group ids look like `flowchart-NodeId-12`.
  const m = raw.match(/^(?:flowchart-)?([A-Za-z][A-Za-z0-9_]*)(?:-\d+)?$/);
  return m ? m[1] : "";
}

export default function MermaidRenderer({
  code,
  className = "",
  onRenderError,
  onCodeChange,
}: MermaidRendererProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const svgHostRef = useRef<HTMLDivElement>(null);
  const onRenderErrorRef = useRef(onRenderError);
  useEffect(() => {
    onRenderErrorRef.current = onRenderError;
  }, [onRenderError]);

  const [error, setError] = useState<string | null>(null);
  const [rendered, setRendered] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [draftCode, setDraftCode] = useState(code);
  const [prevPropCode, setPrevPropCode] = useState(code);
  const [copied, setCopied] = useState(false);
  const [selectedNode, setSelectedNode] = useState<{
    id: string;
    label: string;
    editValue: string;
    x: number;
    y: number;
  } | null>(null);

  if (code !== prevPropCode) {
    setPrevPropCode(code);
    setDraftCode(code);
  }

  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pointerMovedRef = useRef(false);
  const editTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (editTimerRef.current) clearTimeout(editTimerRef.current);
    };
  }, []);

  const resetView = useCallback(() => {
    setView({ scale: 1, x: 0, y: 0 });
  }, []);

  const fitView = useCallback(() => {
    const vp = viewportRef.current;
    const svg = svgHostRef.current?.querySelector("svg");
    if (!vp || !svg) {
      resetView();
      return;
    }
    const vpRect = vp.getBoundingClientRect();
    const vb = svg.viewBox?.baseVal;
    setView((curr) => {
      const svgW = (vb && vb.width) || svg.getBoundingClientRect().width / curr.scale || 600;
      const svgH = (vb && vb.height) || svg.getBoundingClientRect().height / curr.scale || 400;
      const nextScale = Math.min(
        2.2,
        Math.max(0.4, Math.min((vpRect.width - 48) / svgW, (vpRect.height - 48) / svgH))
      );
      return { scale: Number(nextScale.toFixed(2)), x: 0, y: 0 };
    });
  }, [resetView]);

  useEffect(() => {
    if (!code || !svgHostRef.current) return;

    let cancelled = false;
    const id = `mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    async function render() {
      const cleanCode = sanitizeMermaidCode(code);
      try {
        const mermaid = await getInitializedMermaid();
        const { svg } = await mermaid.render(id, cleanCode);
        if (!cancelled && svgHostRef.current) {
          svgHostRef.current.innerHTML = svg;
          const svgEl = svgHostRef.current.querySelector("svg");
          let initialScale = 1;
          if (svgEl) {
            svgEl.style.maxWidth = "none";
            svgEl.style.height = "auto";
            // Mark nodes interactive with subtle cursor hint
            svgEl.querySelectorAll(".node").forEach((n) => {
              (n as HTMLElement).style.cursor = "pointer";
            });
            const vpRect = viewportRef.current?.getBoundingClientRect();
            const vb = svgEl.viewBox?.baseVal;
            const svgW = (vb && vb.width) || svgEl.getBoundingClientRect().width || 0;
            const svgH = (vb && vb.height) || svgEl.getBoundingClientRect().height || 0;
            if (vpRect && svgW > 0 && svgH > 0) {
              const fit = Math.min((vpRect.width - 48) / svgW, (vpRect.height - 48) / svgH);
              if (fit < 1) {
                initialScale = Math.max(0.45, Number(fit.toFixed(2)));
              }
            }
          }
          setRendered(true);
          setError(null);
          setView({ scale: initialScale, x: 0, y: 0 });
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("Mermaid syntax issue:", msg);
          if (svgHostRef.current) svgHostRef.current.innerHTML = "";
          setError("Could not render diagram — edit syntax below or ask Synap to fix it");
          setRendered(false);
          onRenderErrorRef.current?.(msg.slice(0, 260), cleanCode);
        }
      } finally {
        const tempWrapper = document.getElementById(`d${id}`);
        if (tempWrapper?.parentElement === document.body) tempWrapper.remove();
        const tempSvg = document.getElementById(id);
        if (tempSvg?.parentElement === document.body) tempSvg.remove();
      }
    }

    void render();
    return () => {
      cancelled = true;
    };
  }, [code]);

  // Cursor-centered mouse wheel zoom (skip inside code editor textarea).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const handleWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest("textarea, input, [data-mermaid-ui]")) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const rect = vp.getBoundingClientRect();
      const cursorX = e.clientX - rect.left - rect.width / 2;
      const cursorY = e.clientY - rect.top - rect.height / 2;

      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setView((curr) => {
        const nextScale = Math.min(3.5, Math.max(0.3, Number((curr.scale * factor).toFixed(3))));
        const ratio = nextScale / curr.scale;
        return {
          scale: nextScale,
          x: cursorX - (cursorX - curr.x) * ratio,
          y: cursorY - (cursorY - curr.y) * ratio,
        };
      });
    };

    vp.addEventListener("wheel", handleWheel, { passive: false });
    return () => vp.removeEventListener("wheel", handleWheel);
  }, []);

  const commitCode = useCallback(
    (next: string) => {
      setDraftCode(next);
      if (editTimerRef.current) clearTimeout(editTimerRef.current);
      editTimerRef.current = setTimeout(() => {
        onCodeChange?.(next);
      }, 280);
    },
    [onCodeChange]
  );

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handlePasteDiagram = async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) return;
      const looksLikeMermaid =
        /^(?:flowchart|graph|sequenceDiagram|stateDiagram|classDiagram|erDiagram|pie|gantt|mindmap)\b/m.test(
          clip
        );
      const next = looksLikeMermaid ? clip : appendMermaidNode(draftCode, clip.slice(0, 80));
      setDraftCode(next);
      onCodeChange?.(next);
      if (!looksLikeMermaid) setShowEditor(true);
    } catch {
      setShowEditor(true);
    }
  };

  const handleSvgClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (pointerMovedRef.current) return;
    const target = e.target as Element | null;
    const nodeEl = target?.closest(".node");
    if (!nodeEl || !viewportRef.current) {
      setSelectedNode(null);
      return;
    }
    const label = (nodeEl.textContent || "").replace(/\s+/g, " ").trim();
    const id = extractNodeIdFromDom(nodeEl);
    const vpRect = viewportRef.current.getBoundingClientRect();
    const nodeRect = nodeEl.getBoundingClientRect();
    setSelectedNode({
      id,
      label,
      editValue: label,
      x: Math.min(vpRect.width - 280, Math.max(16, nodeRect.left - vpRect.left + nodeRect.width / 2 - 130)),
      y: Math.min(vpRect.height - 140, Math.max(54, nodeRect.bottom - vpRect.top + 10)),
    });
  };

  return (
    <div className={`relative w-full h-full min-h-[460px] flex flex-col gap-2 min-w-0 ${className}`}>
      <div
        ref={viewportRef}
        onDoubleClick={resetView}
        onClick={handleSvgClick}
        onPointerDown={(e) => {
          pointerMovedRef.current = false;
          if (error || e.button !== 0) return;
          if ((e.target as HTMLElement).closest("button, input, textarea, [data-mermaid-ui]")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setIsDragging(true);
          dragStartRef.current = { x: e.clientX, y: e.clientY, panX: view.x, panY: view.y };
        }}
        onPointerMove={(e) => {
          if (!dragStartRef.current) return;
          const dx = e.clientX - dragStartRef.current.x;
          const dy = e.clientY - dragStartRef.current.y;
          if (Math.hypot(dx, dy) > 4) pointerMovedRef.current = true;
          const baseX = dragStartRef.current.panX;
          const baseY = dragStartRef.current.panY;
          setView((curr) => ({ ...curr, x: baseX + dx, y: baseY + dy }));
        }}
        onPointerUp={(e) => {
          if (dragStartRef.current) {
            dragStartRef.current = null;
            setIsDragging(false);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }
        }}
        onPointerCancel={() => {
          dragStartRef.current = null;
          setIsDragging(false);
        }}
        className={`relative flex-1 min-h-[300px] overflow-hidden rounded-2xl border border-slate-200/70 bg-white flex items-center justify-center ${
          error ? "" : isDragging ? "cursor-grabbing" : "cursor-grab"
        }`}
        title="Click any node to edit/copy • Drag to pan • Scroll to zoom • Double-click to reset"
      >
        {/* Floating Zoom, Edit, Copy & Paste Toolbar */}
        <div
          data-mermaid-ui="true"
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute top-3 right-3 z-20 flex items-center gap-1 bg-white/95 backdrop-blur-md border border-slate-200/80 shadow-sm rounded-xl px-2 py-1 text-slate-700"
        >
          {onCodeChange && (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = appendMermaidNode(draftCode, "New Step");
                  setDraftCode(next);
                  onCodeChange(next);
                }}
                className="px-2 py-1 rounded-lg hover:bg-slate-100 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                title="Add node to diagram"
              >
                <Plus className="w-3.5 h-3.5" /> Node
              </button>
              <button
                type="button"
                onClick={() => setShowEditor((v) => !v)}
                className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  showEditor ? "bg-slate-900 text-white" : "hover:bg-slate-100"
                }`}
                title="Edit diagram source code"
              >
                <Code2 className="w-3.5 h-3.5" /> Edit
              </button>
              <button
                type="button"
                onClick={() => void handlePasteDiagram()}
                className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                title="Paste Mermaid code or node text"
                aria-label="Paste into diagram"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void handleCopyText(selectedNode?.label || code)}
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            title={selectedNode ? "Copy selected node text" : "Copy Mermaid diagram code"}
            aria-label="Copy diagram"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <div className="w-[1px] h-4 bg-slate-200 mx-0.5" />
          <button
            type="button"
            onClick={() =>
              setView((v) => ({ ...v, scale: Math.max(0.3, Number((v.scale - 0.2).toFixed(2))) }))
            }
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-bold tabular-nums min-w-[42px] text-center">
            {Math.round(view.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setView((v) => ({ ...v, scale: Math.min(3.5, Number((v.scale + 0.2).toFixed(2))) }))
            }
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitView}
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            title="Fit diagram to view"
            aria-label="Fit diagram"
          >
            {view.scale < 1 ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={resetView}
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            title="Reset zoom and position"
            aria-label="Reset view"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Always keep svgHostRef mounted so subsequent valid diagrams recover cleanly after an error. */}
        <div
          ref={svgHostRef}
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            transformOrigin: "center center",
            transition: isDragging ? "none" : "transform 80ms ease-out",
          }}
          className={`flex items-center justify-center transition-opacity duration-200 ${
            rendered && !error ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
        />

        {/* Selected Node Inline Editor Popover */}
        {selectedNode && onCodeChange && (
          <div
            data-mermaid-ui="true"
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            style={{ left: selectedNode.x, top: selectedNode.y }}
            className="absolute z-30 w-64 p-2.5 rounded-2xl bg-white border border-slate-200 shadow-xl flex flex-col gap-2 select-text"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Node {selectedNode.id || ""}
              </span>
              <button
                type="button"
                onClick={() => setSelectedNode(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close node editor"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              autoFocus
              value={selectedNode.editValue}
              onChange={(e) =>
                setSelectedNode({ ...selectedNode, editValue: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const next = replaceMermaidNodeLabel(
                    draftCode,
                    selectedNode.label,
                    selectedNode.editValue
                  );
                  setDraftCode(next);
                  onCodeChange(next);
                  setSelectedNode(null);
                } else if (e.key === "Escape") {
                  setSelectedNode(null);
                }
              }}
              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-900 outline-none focus:border-indigo-500"
            />
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleCopyText(selectedNode.editValue)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="Copy text"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = appendMermaidNode(
                      draftCode,
                      "Next Step",
                      selectedNode.id || undefined
                    );
                    setDraftCode(next);
                    onCodeChange(next);
                    setSelectedNode(null);
                  }}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="Add connected child node"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = removeMermaidNode(
                      draftCode,
                      selectedNode.id,
                      selectedNode.label
                    );
                    setDraftCode(next);
                    onCodeChange(next);
                    setSelectedNode(null);
                  }}
                  className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                  title="Delete node"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = replaceMermaidNodeLabel(
                    draftCode,
                    selectedNode.label,
                    selectedNode.editValue
                  );
                  setDraftCode(next);
                  onCodeChange(next);
                  setSelectedNode(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold hover:bg-black cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            className="absolute inset-0 z-10 w-full flex flex-col items-center justify-center p-6 rounded-2xl gap-3"
            style={{ background: "rgba(239,68,68,0.05)", border: "1px solid rgba(239,68,68,0.18)" }}
          >
            <p className="text-sm font-semibold text-rose-600">{error}</p>
            <pre className="w-full max-w-2xl max-h-48 overflow-auto text-[11px] bg-white/90 text-slate-600 p-3 rounded-xl border border-rose-200 font-mono select-text">
              {code}
            </pre>
            {onCodeChange && (
              <button
                type="button"
                onClick={() => setShowEditor(true)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-black cursor-pointer"
              >
                Open Diagram Editor
              </button>
            )}
          </div>
        )}
      </div>

      {/* Interactive Diagram Code Editor (Copy / Paste / Edit live) */}
      {showEditor && onCodeChange && (
        <div
          data-mermaid-ui="true"
          className="h-44 shrink-0 rounded-2xl border border-slate-200 bg-slate-50/90 p-3 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-700">
              Mermaid Diagram Source (supports copy, paste & live editing)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyText(draftCode)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="p-0.5 rounded hover:bg-slate-200 text-slate-500 cursor-pointer"
                aria-label="Close diagram editor"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <textarea
            value={draftCode}
            onChange={(e) => commitCode(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full resize-none rounded-xl border border-slate-200 bg-white p-2.5 font-mono text-xs text-slate-900 outline-none focus:border-indigo-500 select-text"
            placeholder={'flowchart LR\n  A["Start"] --> B["End"]'}
          />
        </div>
      )}
    </div>
  );
}
