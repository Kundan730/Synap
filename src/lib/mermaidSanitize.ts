/**
 * Repairs common LLM-generated Mermaid syntax issues (unquoted special characters in
 * node/edge labels) while avoiding corruption of quoted strings or non-flowchart diagrams.
 */
function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/```(?:mermaid)?\s*\n([\s\S]*?)\n```/i);
  if (match) return match[1].trim();
  return trimmed.replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/i, "").trim();
}

export function sanitizeMermaidCode(raw: string): string {
  const cleaned = stripFences(raw);
  if (!cleaned) return "";

  const firstContentLine =
    cleaned
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("%%")) || "";

  // Only apply flowchart-specific quoting heuristics to graph/flowchart diagrams.
  if (!/^(?:graph|flowchart)\b/i.test(firstContentLine)) {
    return cleaned;
  }

  return cleaned
    .split("\n")
    .map((line) => {
      if (/^\s*(?:%%|subgraph\b|end\b|classDef\b|class\b|style\b|linkStyle\b|click\b|direction\b)/i.test(line)) {
        return line;
      }

      // Quote unquoted pipe edge labels like -->|Error (e)| safely.
      let out = line.replace(
        /(-->|---|-\.->|==>)\|([^"|][^|]*)\|/g,
        (full, arrow: string, label: string) => {
          const trimmed = label.trim();
          if (!trimmed || /^".*"$/.test(trimmed)) return full;
          if (/[()/:+<>=&;{}]/.test(trimmed)) {
            return `${arrow}|"${trimmed.replace(/"/g, "'")}"|`;
          }
          return full;
        }
      );

      // Quote unquoted square-bracket node labels like A[Feedback (+/-)] without touching
      // already-quoted labels `A["arr[0]"]` or parallelogram/trapezoid `A[/text/]` shapes.
      out = out.replace(
        /\b([A-Za-z0-9_]+)\[([^"\/\\\[\]]+)\]/g,
        (full, id: string, label: string) => {
          const trimmed = label.trim();
          if (!trimmed) return full;
          if (/[()/:+<>=&;{},]/.test(trimmed)) {
            return `${id}["${trimmed.replace(/"/g, "'")}"]`;
          }
          return full;
        }
      );

      return out;
    })
    .join("\n");
}

export function isPlausibleMermaidSyntax(code: string): boolean {
  const first = code
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("%%"));
  if (!first) return false;
  return /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|C4Context|xychart-beta)\b/i.test(
    first
  );
}
