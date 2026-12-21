"use client";

import { useState } from "react";
import { Loader2, Printer } from "lucide-react";
import { buildStudyPackPrintableHtml, printHtmlDocument, type StudyPackInput } from "@/lib/export";

export default function SharePrintButton({ pack }: { pack: StudyPackInput }) {
  const [busy, setBusy] = useState(false);

  const handlePrint = async () => {
    setBusy(true);
    try {
      const html = buildStudyPackPrintableHtml({ ...pack, scope: "full" });
      await printHtmlDocument(
        html,
        `${(pack.topic || "synap-shared").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handlePrint()}
      disabled={busy}
      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-black transition-colors cursor-pointer disabled:opacity-50"
    >
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
      Save PDF
    </button>
  );
}
