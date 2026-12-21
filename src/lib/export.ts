import katex from "katex";

export interface ExportMessage {
  role: "user" | "ai";
  text: string;
  time?: string;
}

export interface ExportFlashcard {
  front: string;
  back: string;
  topic?: string;
}

export interface ExportBoardPage {
  title: string;
  dataUrl: string;
}

export type ExportScope = "notes" | "summary" | "full";

export interface StudyPackInput {
  topic: string;
  room: string;
  scope?: ExportScope;
  notesMd?: string;
  summaryMd?: string;
  teachSummary?: string;
  teachSnapshotDataUrl?: string;
  teachPages?: ExportBoardPage[];
  mermaidCode?: string;
  desmosEquations?: string[];
  geogebraCommands?: string[];
  sandboxLang?: string;
  sandboxCode?: string;
  messages?: ExportMessage[];
  flashcards?: ExportFlashcard[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeImageDataUrl(url: string | undefined): url is string {
  return Boolean(url && /^data:image\/(jpeg|png|webp);base64,/i.test(url));
}

function renderLatexSafe(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

export function buildStudyPackMarkdown(pack: StudyPackInput): string {
  const scope = pack.scope ?? "full";
  const sections: string[] = [
    `# ${pack.topic || "Synap Study Pack"}`,
    `_Room: ${pack.room} · Exported ${new Date().toLocaleString()}_`,
  ];

  const includeSummary = scope === "full" || scope === "summary";
  const includeNotes = scope === "full" || scope === "notes";

  if (includeSummary && pack.summaryMd?.trim()) {
    sections.push(`## Summary\n\n${pack.summaryMd.trim()}`);
  }
  if (includeNotes && pack.notesMd?.trim()) {
    sections.push(`## Notes\n\n${pack.notesMd.trim()}`);
  }
  if (scope === "full" && pack.teachSummary?.trim()) {
    sections.push(`## Plain Whiteboard\n\n${pack.teachSummary.trim()}`);
  }
  if (scope === "full" && pack.desmosEquations && pack.desmosEquations.length > 0) {
    sections.push(
      `## Equations (Desmos)\n\n${pack.desmosEquations.map((eq) => `- \`${eq}\``).join("\n")}`
    );
  }
  if (scope === "full" && pack.geogebraCommands && pack.geogebraCommands.length > 0) {
    sections.push(
      `## Geometry Construction (GeoGebra)\n\n\`\`\`\n${pack.geogebraCommands.join("\n")}\n\`\`\``
    );
  }
  if (scope === "full" && pack.mermaidCode?.trim()) {
    sections.push(`## Diagram (Mermaid)\n\n\`\`\`mermaid\n${pack.mermaidCode.trim()}\n\`\`\``);
  }
  if (scope === "full" && pack.sandboxCode?.trim()) {
    sections.push(
      `## Code Sandbox (${pack.sandboxLang || "react"})\n\n\`\`\`${pack.sandboxLang || "js"}\n${pack.sandboxCode.trim()}\n\`\`\``
    );
  }
  if (scope === "full" && pack.flashcards && pack.flashcards.length > 0) {
    sections.push(
      `## Flashcards\n\n${pack.flashcards
        .map((c, i) => `${i + 1}. **Q:** ${c.front}\n   **A:** ${c.back}`)
        .join("\n\n")}`
    );
  }
  if (scope === "full" && pack.messages && pack.messages.length > 0) {
    sections.push(
      `## Transcript\n\n${pack.messages
        .map((m) => `**${m.role === "user" ? "You" : "Synap AI"}${m.time ? ` (${m.time})` : ""}:** ${m.text}`)
        .join("\n\n")}`
    );
  }

  return sections.join("\n\n---\n\n") + "\n";
}

function renderSafeInline(text: string): string {
  // Stash inline code & math spans first so markdown formatting never corrupts LaTeX/code.
  const tokens: string[] = [];
  const stash = (html: string) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000T${idx}\u0000`;
  };

  let s = text.replace(/`([^`]+)`/g, (_m, code: string) => stash(`<code>${escapeHtml(code)}</code>`));
  s = s.replace(/\$([^$\n]+?)\$/g, (_m, tex: string) => stash(renderLatexSafe(tex, false)));

  s = escapeHtml(s)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");

  return s.replace(/\u0000T(\d+)\u0000/g, (_m, idxStr: string) => tokens[Number(idxStr)] ?? "");
}

function renderSafeMarkdownBlocks(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inUl = false;
  let inOl = false;
  let inCode = false;
  let codeLines: string[] = [];
  let inMathBlock = false;
  let mathLines: string[] = [];

  const closeLists = () => {
    if (inUl) {
      out.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      out.push("</ol>");
      inOl = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (inCode) {
      if (trimmed.startsWith("```")) {
        out.push(`<pre>${escapeHtml(codeLines.join("\n"))}</pre>`);
        inCode = false;
        codeLines = [];
      } else {
        codeLines.push(rawLine);
      }
      continue;
    }

    if (inMathBlock) {
      if (trimmed === "$$" || trimmed.endsWith("$$")) {
        const tail = trimmed === "$$" ? "" : trimmed.slice(0, -2);
        if (tail.trim()) mathLines.push(tail);
        out.push(`<div class="math-block">${renderLatexSafe(mathLines.join("\n"), true)}</div>`);
        inMathBlock = false;
        mathLines = [];
      } else {
        mathLines.push(rawLine);
      }
      continue;
    }

    if (trimmed.startsWith("```")) {
      closeLists();
      inCode = true;
      codeLines = [];
      continue;
    }

    if (trimmed.startsWith("$$")) {
      closeLists();
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        out.push(`<div class="math-block">${renderLatexSafe(trimmed.slice(2, -2), true)}</div>`);
      } else {
        inMathBlock = true;
        mathLines = trimmed.slice(2).trim() ? [trimmed.slice(2)] : [];
      }
      continue;
    }

    if (!trimmed) {
      closeLists();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      closeLists();
      out.push("<hr />");
    } else if (trimmed.startsWith("### ")) {
      closeLists();
      out.push(`<h3>${renderSafeInline(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith("## ")) {
      closeLists();
      out.push(`<h2>${renderSafeInline(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith("# ")) {
      closeLists();
      out.push(`<h1>${renderSafeInline(trimmed.slice(2))}</h1>`);
    } else if (trimmed.startsWith("> ")) {
      closeLists();
      out.push(`<blockquote>${renderSafeInline(trimmed.slice(2))}</blockquote>`);
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (inOl) {
        out.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        out.push("<ul>");
        inUl = true;
      }
      out.push(`<li>${renderSafeInline(trimmed.replace(/^[-*]\s+/, ""))}</li>`);
    } else if (/^\d+\.\s+/.test(trimmed)) {
      if (inUl) {
        out.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        out.push("<ol>");
        inOl = true;
      }
      out.push(`<li>${renderSafeInline(trimmed.replace(/^\d+\.\s+/, ""))}</li>`);
    } else {
      closeLists();
      out.push(`<p>${renderSafeInline(trimmed)}</p>`);
    }
  }

  closeLists();
  if (inCode && codeLines.length) {
    out.push(`<pre>${escapeHtml(codeLines.join("\n"))}</pre>`);
  }
  if (inMathBlock && mathLines.length) {
    out.push(`<div class="math-block">${renderLatexSafe(mathLines.join("\n"), true)}</div>`);
  }
  return out.join("\n");
}

export function buildStudyPackPrintableHtml(pack: StudyPackInput): string {
  const scope = pack.scope ?? "full";
  const sections: string[] = [];

  const includeSummary = scope === "full" || scope === "summary";
  const includeNotes = scope === "full" || scope === "notes";

  if (includeSummary && pack.summaryMd?.trim()) {
    sections.push(`<section><h2>Summary</h2>${renderSafeMarkdownBlocks(pack.summaryMd)}</section>`);
  }
  if (includeNotes && pack.notesMd?.trim()) {
    sections.push(`<section><h2>Notes</h2>${renderSafeMarkdownBlocks(pack.notesMd)}</section>`);
  }

  const validPages = (pack.teachPages ?? []).filter((p) => isSafeImageDataUrl(p.dataUrl));
  if (validPages.length > 0) {
    sections.push(
      `<section class="board-pages"><h2>Whiteboard Pages (${validPages.length})</h2>${validPages
        .map(
          (pg, i) =>
            `<figure class="board-figure"><figcaption>Page ${i + 1}: ${escapeHtml(pg.title || `Page ${i + 1}`)}</figcaption><img class="board-img" src="${escapeHtml(pg.dataUrl)}" alt="Whiteboard page ${i + 1}" /></figure>`
        )
        .join("")}</section>`
    );
  } else if (isSafeImageDataUrl(pack.teachSnapshotDataUrl)) {
    sections.push(
      `<section><h2>Whiteboard Snapshot</h2><img class="board-img" src="${escapeHtml(pack.teachSnapshotDataUrl)}" alt="Whiteboard snapshot" /></section>`
    );
  }

  if (scope === "full" && pack.desmosEquations?.length) {
    sections.push(
      `<section><h2>Equations (Desmos)</h2><ul>${pack.desmosEquations.map((eq) => `<li><code>${escapeHtml(eq)}</code></li>`).join("")}</ul></section>`
    );
  }
  if (scope === "full" && pack.geogebraCommands?.length) {
    sections.push(
      `<section><h2>Geometry Construction</h2><pre>${escapeHtml(pack.geogebraCommands.join("\n"))}</pre></section>`
    );
  }
  if (scope === "full" && pack.mermaidCode?.trim()) {
    sections.push(
      `<section><h2>Diagram (Mermaid Source)</h2><pre>${escapeHtml(pack.mermaidCode.trim())}</pre></section>`
    );
  }
  if (scope === "full" && pack.sandboxCode?.trim()) {
    sections.push(
      `<section><h2>Code Sandbox (${escapeHtml(pack.sandboxLang || "react")})</h2><pre>${escapeHtml(pack.sandboxCode.trim())}</pre></section>`
    );
  }
  if (scope === "full" && pack.flashcards?.length) {
    sections.push(
      `<section><h2>Flashcards</h2>${pack.flashcards
        .map(
          (c, i) =>
            `<div class="card"><strong>${i + 1}. Q:</strong> ${escapeHtml(c.front)}<br/><strong>A:</strong> ${escapeHtml(c.back)}</div>`
        )
        .join("")}</section>`
    );
  }
  if (scope === "full" && pack.messages?.length) {
    sections.push(
      `<section><h2>Transcript</h2>${pack.messages
        .map(
          (m) =>
            `<div class="msg ${m.role === "user" ? "msg-user" : "msg-ai"}"><div class="meta">${m.role === "user" ? "You" : "Synap AI"}${m.time ? ` · ${escapeHtml(m.time)}` : ""}</div><div>${renderSafeInline(m.text)}</div></div>`
        )
        .join("")}</section>`
    );
  }

  const label =
    scope === "notes" ? "Session Notes" : scope === "summary" ? "Session Summary" : "Study Pack";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(pack.topic || "Synap Study Pack")} — ${label}</title>
<style>
  @page { margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; max-width: 800px; margin: 0 auto; padding: 24px 20px; line-height: 1.62; background: #fff; font-size: 13.5px; }
  header.doc-head { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; }
  .eyebrow { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: #64748b; margin-bottom: 4px; }
  h1 { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.025em; line-height: 1.2; }
  h2 { font-size: 16px; margin: 22px 0 8px; padding-bottom: 5px; border-bottom: 1px solid #e2e8f0; color: #0f172a; page-break-after: avoid; }
  h3 { font-size: 14px; margin: 14px 0 4px; color: #1e293b; page-break-after: avoid; }
  p { margin: 6px 0; }
  .sub { color: #64748b; font-size: 12px; }
  code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 0.9em; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  pre { background: #0f172a; color: #e2e8f0; padding: 12px 14px; border-radius: 10px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; font-size: 11.5px; line-height: 1.48; page-break-inside: avoid; }
  blockquote { margin: 10px 0; padding: 8px 14px; border-left: 3px solid #6366f1; background: #f8fafc; color: #334155; border-radius: 0 8px 8px 0; }
  ul, ol { padding-left: 22px; margin: 6px 0; }
  li { margin: 3px 0; }
  hr { border: 0; border-top: 1px solid #e2e8f0; margin: 18px 0; }
  .math-block { margin: 10px 0; padding: 6px 0; overflow-x: auto; text-align: center; }
  .board-figure { margin: 12px 0 18px; page-break-inside: avoid; }
  .board-figure figcaption { font-size: 11px; font-weight: 700; color: #475569; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.05em; }
  .board-img { width: 100%; max-height: 920px; object-fit: contain; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
  .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px; margin: 8px 0; background: #f8fafc; page-break-inside: avoid; }
  .msg { padding: 8px 12px; border-radius: 10px; margin: 6px 0; page-break-inside: avoid; }
  .msg-user { background: #f1f5f9; }
  .msg-ai { background: #eef2ff; border: 1px solid #e0e7ff; }
  .meta { font-size: 10px; font-weight: 700; color: #64748b; margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.04em; }
  @media print {
    .no-print { display: none !important; }
    body { margin: 0; padding: 0; max-width: none; }
    pre { background: #f8fafc !important; color: #0f172a !important; border: 1px solid #cbd5e1; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .board-figure { page-break-before: auto; break-inside: avoid; }
  }
</style>
</head>
<body>
  <header class="doc-head">
    <div class="eyebrow">Synap · ${label}</div>
    <h1>${escapeHtml(pack.topic || "Synap Study Pack")}</h1>
    <div class="sub">Room: ${escapeHtml(pack.room)} · Exported ${escapeHtml(new Date().toLocaleString())}</div>
  </header>
  ${sections.length > 0 ? sections.join("\n") : "<p><em>Nothing to export yet — generate Notes or Summary or draw on the whiteboard first.</em></p>"}
</body>
</html>`;
}

export function downloadHtmlFile(html: string, filename: string): void {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".html") ? filename : `${filename}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Prints an HTML document cleanly via an off-screen same-origin `<iframe>` (using `srcdoc`).
 * Avoids `window.open("", "_blank", "noopener,noreferrer")` which opens blank tabs in Chromium/Safari
 * and avoids popup blockers entirely. Clones loaded stylesheet links so KaTeX math prints crisply.
 */
export async function printHtmlDocument(html: string, fallbackFilename = "synap-study-pack.html"): Promise<"printed" | "downloaded"> {
  if (typeof document === "undefined") {
    throw new Error("Print is only available in the browser");
  }

  // Clone app stylesheet links (e.g., KaTeX CSS/fonts) into the iframe head for exact math rendering.
  const stylesheetTags = Array.from(document.head.querySelectorAll('link[rel="stylesheet"]'))
    .map((el) => el.outerHTML)
    .join("\n");
  const enrichedHtml = stylesheetTags
    ? html.replace("</head>", `${stylesheetTags}\n</head>`)
    : html;

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.left = "-9999px";
  iframe.style.top = "0";
  iframe.style.width = "816px";
  iframe.style.height = "1056px";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";

  const cleanup = () => {
    try {
      iframe.remove();
    } catch {
      // ignore
    }
  };

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    iframe.onload = done;
    setTimeout(done, 1500);
    iframe.srcdoc = enrichedHtml;
    document.body.appendChild(iframe);
  });

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    cleanup();
    downloadHtmlFile(enrichedHtml, fallbackFilename);
    return "downloaded";
  }

  // Wait for embedded board snapshots & KaTeX stylesheets/fonts to finish loading before printing.
  const imgs = Array.from(doc.querySelectorAll("img"));
  await Promise.race([
    Promise.all(
      imgs.map((img) =>
        img.complete
          ? typeof img.decode === "function"
            ? img.decode().catch(() => {})
            : Promise.resolve()
          : new Promise<void>((res) => {
              img.addEventListener("load", () => res(), { once: true });
              img.addEventListener("error", () => res(), { once: true });
            })
      )
    ),
    new Promise<void>((res) => setTimeout(res, 2500)),
  ]);

  if (doc.fonts?.ready) {
    await Promise.race([doc.fonts.ready.catch(() => {}), new Promise<void>((res) => setTimeout(res, 800))]);
  }

  win.addEventListener("afterprint", () => setTimeout(cleanup, 300), { once: true });
  // Safety cleanup in case browser cancels or suppresses `afterprint`.
  setTimeout(cleanup, 60_000);

  try {
    win.focus();
    win.print();
    return "printed";
  } catch {
    cleanup();
    downloadHtmlFile(enrichedHtml, fallbackFilename);
    return "downloaded";
  }
}
