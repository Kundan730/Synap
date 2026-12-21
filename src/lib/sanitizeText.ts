/**
 * Strips stray structured/diagram markup that realtime models occasionally emit
 * in audio-transcription text (e.g. `<LMDX>`, `<Steps>`, `<Step title="...">`,
 * raw fenced mermaid/json/xml blocks) while keeping natural prose and LaTeX intact.
 */
export function stripStructuredMarkup(raw: string): string {
  if (!raw) return "";
  let out = raw;

  // Drop internal reasoning tags and their contents if leaked.
  out = out.replace(/<thinking\b[^>]*>[\s\S]*?<\/thinking>/gi, "");

  // Drop raw fenced mermaid/svg/xml/board blocks accidentally echoed in chat.
  out = out.replace(/```(?:mermaid|svg|xml|lmdx|board|json)\s*\n[\s\S]*?```/gi, "");

  // Convert `<Step title="Foo">` nicely or strip wrapper tags cleanly.
  out = out.replace(/<Step\b[^>]*title\s*=\s*["']([^"']+)["'][^>]*>/gi, "\n- **$1:** ");
  out = out.replace(
    /<\/?(?:LMDX|Steps|Step|Callout|Diagram|Whiteboard|Canvas|Card|Grid|Section|Thinking|ToolCall|Artifact)\b[^>]*>/gi,
    " "
  );

  // Strip raw markdown heading hashes attached directly to leaked tags.
  out = out.replace(/^[ \t]*#{1,4}[ \t]+/gm, "");

  // Collapse excess whitespace and blank lines.
  out = out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  return out;
}
