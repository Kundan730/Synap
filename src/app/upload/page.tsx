"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  FileText,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { authFetch } from "@/lib/clientAuth";

const fadeUp = {
  hidden: { opacity: 0, y: 20 },
  visible: (i: number) => ({ opacity: 1, y: 0, transition: { delay: i * 0.06, duration: 0.45 } }),
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_CONCURRENCY = 2;

interface UploadedFile {
  id: string;
  name: string;
  size: number;
  status: "analyzing" | "ready" | "error";
  title?: string;
  concepts?: string[];
  error?: string;
  uploadId?: string;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function UploadPage() {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadUploads = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    try {
      const res = await authFetch("/api/upload", { signal });
      if (!res.ok) throw new Error(`Could not load documents (HTTP ${res.status})`);
      const data = (await res.json()) as {
        uploads?: Array<{
          id: string;
          filename: string;
          sizeBytes: number;
          title: string;
          concepts: string[];
        }>;
      };
      if (Array.isArray(data.uploads)) {
        setFiles(
          data.uploads.map((u) => ({
            id: u.id,
            uploadId: u.id,
            name: u.filename,
            size: u.sizeBytes,
            status: "ready" as const,
            title: u.title,
            concepts: u.concepts,
          }))
        );
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setLoadError(e instanceof Error ? e.message : "Failed to load uploaded documents");
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    const timer = setTimeout(() => void loadUploads(ac.signal), 0);
    const onAuth = () => void loadUploads();
    window.addEventListener("synap-auth-change", onAuth);
    return () => {
      clearTimeout(timer);
      ac.abort();
      window.removeEventListener("synap-auth-change", onAuth);
    };
  }, [loadUploads]);

  const uploadSingle = async (file: File) => {
    const id = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setFiles((curr) => [
        { id, name: file.name, size: file.size, status: "error", error: "Only PDF files are supported." },
        ...curr,
      ]);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setFiles((curr) => [
        { id, name: file.name, size: file.size, status: "error", error: "File exceeds the 10 MB limit." },
        ...curr,
      ]);
      return;
    }

    setFiles((curr) => [{ id, name: file.name, size: file.size, status: "analyzing" }, ...curr]);

    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await authFetch("/api/upload", { method: "POST", body: fd });
      const text = await res.text();
      let data: {
        error?: string;
        preview?: string;
        title?: string;
        concepts?: string[];
        uploadId?: string;
      } = {};
      try {
        data = JSON.parse(text) as typeof data;
      } catch {
        data = { error: res.ok ? "Unexpected response from server" : `Upload failed (HTTP ${res.status})` };
      }

      if (!res.ok) {
        const detail = data.preview
          ? `${data.error ?? "Upload failed"} — ${data.preview}`
          : data.error ?? `Upload failed (HTTP ${res.status})`;
        setFiles((curr) =>
          curr.map((f) => (f.id === id ? { ...f, status: "error", error: detail } : f))
        );
        return;
      }

      setFiles((curr) =>
        curr.map((f) =>
          f.id === id
            ? {
                ...f,
                status: "ready",
                title: data.title,
                concepts: data.concepts ?? [],
                uploadId: data.uploadId,
              }
            : f
        )
      );
    } catch (e) {
      setFiles((curr) =>
        curr.map((f) =>
          f.id === id
            ? { ...f, status: "error", error: e instanceof Error ? e.message : "Upload failed" }
            : f
        )
      );
    }
  };

  const handleFileList = (list: FileList | null) => {
    if (!list) return;
    const queue = Array.from(list);
    const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, queue.length) }, async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next) await uploadSingle(next);
      }
    });
    void Promise.all(workers);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    handleFileList(e.dataTransfer.files);
  };

  const removeFile = async (f: UploadedFile) => {
    const prev = files;
    setFiles((curr) => curr.filter((c) => c.id !== f.id));
    if (f.uploadId && f.status === "ready") {
      try {
        const res = await authFetch(`/api/upload?id=${encodeURIComponent(f.uploadId)}`, {
          method: "DELETE",
        });
        if (!res.ok) setFiles(prev);
      } catch {
        setFiles(prev);
      }
    }
  };

  return (
    <>
      <Navbar />
      <main
        className="pt-[88px] pb-16"
        style={{ background: "var(--color-bg-soft)", minHeight: "100vh" }}
      >
        <div className="container max-w-4xl">
          <motion.div
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            custom={0}
            className="mb-8"
          >
            <h1 className="text-2xl md:text-3xl font-bold mb-2">Document Upload</h1>
            <p className="text-sm text-slate-600">
              Upload a PDF — Synap chunks and indexes it for live hybrid RAG search and extracts
              teachable concepts.
            </p>
          </motion.div>

          {loadError && (
            <div className="mb-6 flex items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadUploads()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-bold hover:bg-rose-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          )}

          <motion.div
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            custom={1}
            role="button"
            tabIndex={0}
            aria-label="Upload PDF documents"
            className="card mb-8 cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            style={{
              borderStyle: "dashed",
              borderWidth: 2,
              borderColor: dragging ? "var(--color-primary)" : "var(--color-border)",
              background: dragging ? "rgba(79,70,229,0.05)" : "var(--color-bg)",
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                handleFileList(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="flex flex-col items-center py-10">
              <div
                className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4"
                style={{ background: "var(--gradient-card)" }}
              >
                <Upload className="w-8 h-8 text-indigo-600" />
              </div>
              <p className="font-semibold mb-1 text-slate-900">Drop a PDF here, or click to browse</p>
              <p className="text-sm text-slate-500">Up to 10 MB, 120 pages max. PDFs only.</p>
            </div>
          </motion.div>

          <motion.div
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            custom={2}
            className="space-y-4"
          >
            <h2 className="font-semibold text-slate-900">Your Documents</h2>
            {files.length === 0 && (
              <p className="text-sm text-slate-500">
                Nothing uploaded yet. Drop a PDF above to extract concepts and index chunks.
              </p>
            )}
            {files.map((f) => (
              <div key={f.id} className="card">
                <div className="flex items-center gap-4">
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 bg-slate-100">
                    <FileText className="w-5 h-5 text-rose-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold truncate text-slate-900">
                      {f.title ?? f.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {f.name} · {formatSize(f.size)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {f.status === "analyzing" && (
                      <span className="badge badge-primary text-[10px] flex items-center gap-1">
                        <Brain className="w-3 h-3 animate-pulse" />
                        Analyzing
                      </span>
                    )}
                    {f.status === "ready" && (
                      <span className="badge badge-success text-[10px] flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        Ready
                      </span>
                    )}
                    {f.status === "error" && (
                      <span className="badge badge-danger text-[10px] flex items-center gap-1">
                        <X className="w-3 h-3" />
                        Error
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${f.title ?? f.name}`}
                      className="btn-icon"
                      style={{ width: 32, height: 32 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeFile(f);
                      }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {f.status === "error" && f.error && (
                  <p className="mt-3 text-xs text-rose-600">{f.error}</p>
                )}

                {f.concepts && f.concepts.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-100">
                    <p className="text-xs font-medium mb-2 text-slate-500">
                      Extracted Concepts{" "}
                      <span className="text-slate-400 font-normal">
                        — click any to start a focused session
                      </span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {f.concepts.map((c, ci) => {
                        const slug = (f.uploadId ?? f.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(-8);
                        const room = `lab-${slug}-${ci}`;
                        const uploadParam = f.uploadId
                          ? `&uploadId=${encodeURIComponent(f.uploadId)}`
                          : "";
                        return (
                          <Link
                            key={`${f.id}-${ci}`}
                            href={`/session?topic=${encodeURIComponent(c)}&room=${encodeURIComponent(room)}${uploadParam}`}
                            className="badge badge-primary text-[11px] no-underline transition-all hover:scale-105 hover:shadow-md cursor-pointer"
                          >
                            {c}
                          </Link>
                        );
                      })}
                    </div>
                    <Link
                      href={`/session?topic=${encodeURIComponent(f.title ?? f.name)}&room=${encodeURIComponent(`lab-${(f.uploadId ?? f.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(-8)}-doc`)}${f.uploadId ? `&uploadId=${encodeURIComponent(f.uploadId)}` : ""}`}
                      className="btn-primary mt-4 text-xs px-4 py-2 no-underline inline-flex"
                    >
                      <BookOpen className="w-3.5 h-3.5" /> Learn the whole document
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </motion.div>
        </div>
      </main>
    </>
  );
}
