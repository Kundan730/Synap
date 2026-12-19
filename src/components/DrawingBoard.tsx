"use client";

import { useEffect, useRef } from "react";
import { Tldraw, type Editor } from "@tldraw/tldraw";
import "@tldraw/tldraw/tldraw.css";

interface DrawingBoardProps {
  onDrawingChange?: (dataUrl: string, shapeCount: number) => void;
  onRegisterExporter?: (exporter: (() => Promise<{ dataUrl: string; shapeCount: number } | null>) | null) => void;
}

export default function DrawingBoard({
  onDrawingChange,
  onRegisterExporter,
}: DrawingBoardProps) {
  const editorRef = useRef<Editor | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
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

  const exportCanvas = async (): Promise<{ dataUrl: string; shapeCount: number } | null> => {
    const editor = editorRef.current;
    if (!editor) return null;
    const shapeIds = [...editor.getCurrentPageShapeIds()];
    if (shapeIds.length === 0) return null;

    try {
      const result = await editor.toImageDataUrl(shapeIds, {
        format: "jpeg",
        quality: 0.72,
        background: true,
        scale: 0.85,
      });
      return result?.url ? { dataUrl: result.url, shapeCount: shapeIds.length } : null;
    } catch {
      return null;
    }
  };

  const handleMount = (editor: Editor) => {
    editorRef.current = editor;
    latestRegisterRef.current?.(exportCanvas);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unlisten = editor.store.listen(
      () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          void exportCanvas().then((res) => {
            if (res) {
              latestOnChangeRef.current?.(res.dataUrl, res.shapeCount);
            }
          });
        }, 950);
      },
      { scope: "document", source: "user" }
    );

    cleanupRef.current = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unlisten();
    };
  };

  return (
    <div
      className="w-full h-full min-h-[500px] rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-white relative"
      style={{ height: "600px" }}
    >
      <Tldraw persistenceKey="synap-drawing-board" onMount={handleMount} />
    </div>
  );
}
