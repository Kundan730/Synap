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

export interface StudyPackInput {
  topic: string;
  room: string;
  notesMd?: string;
  summaryMd?: string;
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

export function buildStudyPackMarkdown(pack: StudyPackInput): string {
  const sections: string[] = [
    `# ${pack.topic || "Synap Study Pack"}`,
    `_Room: ${pack.room} · Exported ${new Date().toLocaleString()}_`,
  ];

  if (pack.summaryMd?.trim()) {
    sections.push(`## Summary\n\n${pack.summaryMd.trim()}`);
  }
  if (pack.notesMd?.trim()) {
    sections.push(`## Notes\n\n${pack.notesMd.trim()}`);
  }
  if (pack.desmosEquations && pack.desmosEquations.length > 0) {
    sections.push(
      `## Equations (Desmos)\n\n${pack.desmosEquations.map((eq) => `- \`${eq}\``).join("\n")}`
    );
  }
  if (pack.geogebraCommands && pack.geogebraCommands.length > 0) {
    sections.push(
      `## Geometry Construction (GeoGebra)\n\n\`\`\`\n${pack.geogebraCommands.join("\n")}\n\`\`\``
    );
  }
  if (pack.mermaidCode?.trim()) {
    sections.push(`## Diagram (Mermaid)\n\n\`\`\`mermaid\n${pack.mermaidCode.trim()}\n\`\`\``);
  }
  if (pack.sandboxCode?.trim()) {
    sections.push(
      `## Code Sandbox (${pack.sandboxLang || "react"})\n\n\`\`\`${pack.sandboxLang || "js"}\n${pack.sandboxCode.trim()}\n\`\`\``
    );
  }
  if (pack.flashcards && pack.flashcards.length > 0) {
    sections.push(
      `## Flashcards\n\n${pack.flashcards
        .map((c, i) => `${i + 1}. **Q:** ${c.front}\n   **A:** ${c.back}`)
        .join("\n\n")}`
    );
  }
  if (pack.messages && pack.messages.length > 0) {
    sections.push(
      `## Transcript\n\n${pack.messages
        .map((m) => `**${m.role === "user" ? "You" : "Synap AI"}${m.time ? ` (${m.time})` : ""}:** ${m.text}`)
        .join("\n\n")}`
    );
  }

  return sections.join("\n\n---\n\n") + "\n";
}

export function buildStudyPackPrintableHtml(pack: StudyPackInput): string {
  const md = buildStudyPackMarkdown(pack);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(pack.topic || "Synap Study Pack")}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; max-width: 820px; margin: 32px auto; padding: 0 24px; line-height: 1.6; }
  pre { background: #f1f5f9; padding: 16px; border-radius: 12px; overflow-x: auto; white-space: pre-wrap; font-size: 13px; border: 1px solid #e2e8f0; }
  h1 { font-size: 28px; margin-bottom: 4px; }
  .hint { color: #64748b; font-size: 13px; margin-bottom: 24px; }
  @media print { .no-print { display: none; } body { margin: 0; } }
</style>
</head>
<body>
  <div class="no-print" style="margin-bottom:20px;display:flex;justify-content:space-between;align-items:center;">
    <span class="hint">Use Print → Save as PDF to archive this study pack.</span>
    <button onclick="window.print()" style="background:#0f172a;color:#fff;border:0;padding:8px 16px;border-radius:8px;font-weight:700;cursor:pointer;">Print / Save PDF</button>
  </div>
  <pre>${escapeHtml(md)}</pre>
</body>
</html>`;
}
