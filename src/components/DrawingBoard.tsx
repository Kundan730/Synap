"use client";

import { useEffect, useRef } from "react";
import {
  Tldraw,
  b64Vecs,
  createShapeId,
  toRichText,
  type Editor,
  type TLShapeId,
} from "@tldraw/tldraw";
import "@tldraw/tldraw/tldraw.css";

export interface SketchAction {
  op:
    | "rect"
    | "ellipse"
    | "triangle"
    | "diamond"
    | "cloud"
    | "text"
    | "note"
    | "arrow"
    | "freehand"
    | "clear";
  id?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  from?: string;
  to?: string;
  text?: string;
  color?: string;
  fill?: boolean;
  points?: Array<{ x: number; y: number }>;
}

export interface SketchBatch {
  id: string;
  actions: SketchAction[];
  clearFirst?: boolean;
}

interface DrawingBoardProps {
  roomKey?: string;
  aiBatch?: SketchBatch | null;
  onDrawingChange?: (dataUrl: string, shapeCount: number, summary: string) => void;
  onRegisterExporter?: (
    exporter: (() => Promise<{ dataUrl: string; shapeCount: number; summary: string } | null>) | null
  ) => void;
}

type TldrawColor =
  | "black"
  | "grey"
  | "light-violet"
  | "violet"
  | "blue"
  | "light-blue"
  | "yellow"
  | "orange"
  | "green"
  | "light-green"
  | "light-red"
  | "red";

function mapTldrawColor(raw?: string): TldrawColor {
  const c = (raw || "").trim().toLowerCase();
  if (c === "indigo" || c === "blue") return "blue";
  if (c === "red" || c === "rose") return "red";
  if (c === "green" || c === "emerald" || c === "teal") return "green";
  if (c === "amber" || c === "orange") return "orange";
  if (c === "yellow") return "yellow";
  if (c === "purple" || c === "violet") return "violet";
  if (c === "cyan" || c === "light-blue") return "light-blue";
  if (c === "gray" || c === "grey" || c === "slate") return "grey";
  return "black";
}

function extractPlainTextFromRich(rich: unknown): string {
  if (!rich || typeof rich !== "object") return "";
  const node = rich as { text?: unknown; content?: unknown[] };
  if (typeof node.text === "string") return node.text;
  if (Array.isArray(node.content)) {
    return node.content
      .map((child) => extractPlainTextFromRich(child))
      .join(node.content.length > 1 ? " " : "")
      .replace(/\s+/g, " ")
      .trim();
  }
  return "";
}

function summarizeTldrawShapes(editor: Editor): string {
  const shapes = editor.getCurrentPageShapes();
  if (shapes.length === 0) return "Sketch board is open and blank.";
  const lines: string[] = [`Sketch board has ${shapes.length} shape(s):`];
  for (const s of shapes.slice(-30)) {
    const props = (s.props ?? {}) as Record<string, unknown>;
    const text =
      (typeof props.text === "string" && props.text.trim()) ||
      extractPlainTextFromRich(props.richText);
    const label =
      s.type === "geo" ? String(props.geo || "shape") : s.type;
    lines.push(
      `- ${label} (${Math.round(s.x)},${Math.round(s.y)})${text ? `: "${text.slice(0, 90)}"` : ""}`
    );
  }
  if (shapes.length > 30) {
    lines.push(`... (${shapes.length - 30} earlier shape(s) omitted)`);
  }
  return lines.join("\n");
}

function applySketchBatch(
  editor: Editor,
  batch: SketchBatch,
  idMap: Map<string, TLShapeId>
): void {
  const shouldClear = batch.clearFirst || batch.actions.some((a) => a.op === "clear");
  if (shouldClear) {
    const existing = [...editor.getCurrentPageShapeIds()];
    if (existing.length > 0) editor.deleteShapes(existing);
    idMap.clear();
  }

  let autoX = 80;
  let autoY = 100;
  const createdCenter = new Map<string, { x: number; y: number }>();

  for (const act of batch.actions) {
    if (act.op === "clear") continue;
    const shapeId = createShapeId();
    const color = mapTldrawColor(act.color);

    if (
      act.op === "rect" ||
      act.op === "ellipse" ||
      act.op === "triangle" ||
      act.op === "diamond" ||
      act.op === "cloud"
    ) {
      const x = act.x ?? autoX;
      const y = act.y ?? autoY;
      const w = Math.max(80, Math.min(800, act.w ?? 200));
      const h = Math.max(56, Math.min(520, act.h ?? 110));
      editor.createShape({
        id: shapeId,
        type: "geo",
        x,
        y,
        props: {
          geo: act.op === "rect" ? "rectangle" : act.op,
          w,
          h,
          color,
          fill: act.fill ? "semi" : "none",
          richText: toRichText(act.text || ""),
        },
      });
      if (act.id) {
        idMap.set(act.id, shapeId);
        createdCenter.set(act.id, { x: x + w / 2, y: y + h / 2 });
      }
      autoX = x + w + 70;
      if (autoX > 880) {
        autoX = 80;
        autoY += h + 70;
      }
      continue;
    }

    if (act.op === "note") {
      const x = act.x ?? autoX;
      const y = act.y ?? autoY;
      editor.createShape({
        id: shapeId,
        type: "note",
        x,
        y,
        props: {
          color: color === "black" ? "yellow" : color,
          richText: toRichText(act.text || ""),
        },
      });
      if (act.id) {
        idMap.set(act.id, shapeId);
        createdCenter.set(act.id, { x: x + 100, y: y + 100 });
      }
      autoX = x + 230;
      if (autoX > 880) {
        autoX = 80;
        autoY += 230;
      }
      continue;
    }

    if (act.op === "text") {
      const text = (act.text || "").trim();
      if (!text) continue;
      const x = act.x ?? autoX;
      const y = act.y ?? autoY;
      editor.createShape({
        id: shapeId,
        type: "text",
        x,
        y,
        props: {
          color,
          richText: toRichText(text),
          autoSize: true,
        },
      });
      if (act.id) {
        idMap.set(act.id, shapeId);
        createdCenter.set(act.id, { x: x + 80, y: y + 16 });
      }
      autoY += 48;
      continue;
    }

    if (act.op === "arrow") {
      const fromShape = act.from ? idMap.get(act.from) : undefined;
      const toShape = act.to ? idMap.get(act.to) : undefined;
      const fromBounds = fromShape ? editor.getShapePageBounds(fromShape) : null;
      const toBounds = toShape ? editor.getShapePageBounds(toShape) : null;
      const sx =
        act.x ??
        (fromBounds
          ? fromBounds.midX
          : (act.from && createdCenter.get(act.from)?.x) || autoX);
      const sy =
        act.y ??
        (fromBounds
          ? fromBounds.midY
          : (act.from && createdCenter.get(act.from)?.y) || autoY);
      const ex =
        act.x2 ??
        (toBounds
          ? toBounds.midX
          : (act.to && createdCenter.get(act.to)?.x) || sx + 140);
      const ey =
        act.y2 ??
        (toBounds
          ? toBounds.midY
          : (act.to && createdCenter.get(act.to)?.y) || sy);

      editor.createShape({
        id: shapeId,
        type: "arrow",
        x: sx,
        y: sy,
        props: {
          color,
          start: { x: 0, y: 0 },
          end: { x: ex - sx, y: ey - sy },
          richText: toRichText(act.text || ""),
        },
      });
      continue;
    }

    if (act.op === "freehand" && Array.isArray(act.points) && act.points.length >= 2) {
      const minX = Math.min(...act.points.map((p) => p.x));
      const minY = Math.min(...act.points.map((p) => p.y));
      const localPts = act.points.slice(0, 200).map((p) => ({
        x: p.x - minX,
        y: p.y - minY,
        z: 0.5,
      }));
      editor.createShape({
        id: shapeId,
        type: "draw",
        x: minX,
        y: minY,
        props: {
          color,
          segments: [{ type: "free", path: b64Vecs.encodePoints(localPts) }],
          isComplete: true,
        },
      });
    }
  }

  if (editor.getCurrentPageShapeIds().size > 0) {
    editor.zoomToFit({ animation: { duration: 280 } });
  }
}

export default function DrawingBoard({
  roomKey,
  aiBatch,
  onDrawingChange,
  onRegisterExporter,
}: DrawingBoardProps) {
  const editorRef = useRef<Editor | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const idMapRef = useRef<Map<string, TLShapeId>>(new Map());
  const appliedBatchIdRef = useRef<string | null>(null);
  const latestOnChangeRef = useRef(onDrawingChange);
  const latestRegisterRef = useRef(onRegisterExporter);

  useEffect(() => {
    latestOnChangeRef.current = onDrawingChange;
  }, [onDrawingChange]);

  useEffect(() => {
    latestRegisterRef.current = onRegisterExporter;
  }, [onRegisterExporter]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      latestRegisterRef.current?.(null);
      editorRef.current = null;
    };
  }, []);

  const exportCanvas = async (): Promise<{
    dataUrl: string;
    shapeCount: number;
    summary: string;
  } | null> => {
    const editor = editorRef.current;
    if (!editor) return null;
    const shapeIds = [...editor.getCurrentPageShapeIds()];
    const summary = summarizeTldrawShapes(editor);
    if (shapeIds.length === 0) return { dataUrl: "", shapeCount: 0, summary };

    try {
      const result = await editor.toImageDataUrl(shapeIds, {
        format: "jpeg",
        quality: 0.72,
        background: true,
        scale: 0.85,
      });
      return {
        dataUrl: result?.url || "",
        shapeCount: shapeIds.length,
        summary,
      };
    } catch {
      return { dataUrl: "", shapeCount: shapeIds.length, summary };
    }
  };

  useEffect(() => {
    if (!aiBatch || !editorRef.current || appliedBatchIdRef.current === aiBatch.id) return;
    appliedBatchIdRef.current = aiBatch.id;
    applySketchBatch(editorRef.current, aiBatch, idMapRef.current);
  }, [aiBatch]);

  const handleMount = (editor: Editor) => {
    editorRef.current = editor;
    latestRegisterRef.current?.(exportCanvas);

    if (aiBatch && appliedBatchIdRef.current !== aiBatch.id) {
      appliedBatchIdRef.current = aiBatch.id;
      applySketchBatch(editor, aiBatch, idMapRef.current);
    }

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unlisten = editor.store.listen(
      () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          void exportCanvas().then((res) => {
            if (res) {
              latestOnChangeRef.current?.(res.dataUrl, res.shapeCount, res.summary);
            }
          });
        }, 700);
      },
      { scope: "document", source: "user" }
    );

    cleanupRef.current = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unlisten();
    };
  };

  const safePersistenceKey = roomKey
    ? `synap-drawing-${roomKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`
    : "synap-drawing-board";

  return (
    <div className="w-full h-full min-h-[480px] rounded-[22px] overflow-hidden shadow-sm border border-slate-200 bg-white relative">
      <Tldraw key={safePersistenceKey} persistenceKey={safePersistenceKey} onMount={handleMount} />
    </div>
  );
}
