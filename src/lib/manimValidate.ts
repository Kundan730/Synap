/**
 * Lightweight Python lexer-aware pre-validator for LLM-generated Manim scripts.
 * Ignores delimiters and keywords inside string literals and `#` comments.
 */
const ALLOWED_IMPORTS = new Set([
  "manim",
  "numpy",
  "math",
  "random",
  "itertools",
  "functools",
  "typing",
  "collections",
  "colorsys",
  "decimal",
  "fractions",
  "dataclasses",
  "enum",
  "operator",
  "string",
]);

const FORBIDDEN_PATTERNS = [
  { re: /\b(?:eval|exec|compile|__import__|open|input|breakpoint)\s*\(/, label: "Forbidden call" },
  { re: /\b(?:os|sys|subprocess|socket|urllib|requests|httpx|pathlib|shutil)\b/, label: "Forbidden module reference" },
];

export function stripPythonStringsAndComments(code: string): string {
  let out = "";
  let i = 0;
  const n = code.length;

  while (i < n) {
    const ch = code[i];

    // Line comment
    if (ch === "#") {
      while (i < n && code[i] !== "\n") i += 1;
      continue;
    }

    // Triple-quoted string
    const tri = code.slice(i, i + 3);
    if (tri === '"""' || tri === "'''") {
      i += 3;
      while (i < n) {
        if (code[i] === "\\" && i + 1 < n) {
          i += 2;
          continue;
        }
        if (code.slice(i, i + 3) === tri) {
          i += 3;
          break;
        }
        if (code[i] === "\n") out += "\n";
        i += 1;
      }
      out += " ";
      continue;
    }

    // Single/double quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (code[i] === "\\" && i + 1 < n) {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        if (code[i] === "\n") {
          out += "\n";
          break;
        }
        i += 1;
      }
      out += " ";
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

export function prevalidateManimCode(code: string): string | null {
  if (!code || !code.trim()) return "Empty Manim script";

  const stripped = stripPythonStringsAndComments(code);

  if (!/\bfrom\s+manim\s+import\b/.test(stripped) && !/\bimport\s+manim\b/.test(stripped)) {
    return "Missing 'from manim import *'";
  }
  if (!/class\s+Scene\s*\(\s*Scene\s*\)\s*:/.test(stripped)) {
    return "Missing 'class Scene(Scene):'";
  }

  // Import allowlist check
  for (const line of stripped.split("\n")) {
    const t = line.trim();
    const fromMatch = t.match(/^from\s+([A-Za-z_][A-Za-z0-9_]*)(?:\.[A-Za-z0-9_.*]+)?\s+import\b/);
    if (fromMatch && !ALLOWED_IMPORTS.has(fromMatch[1])) {
      return `Disallowed import: ${fromMatch[1]}`;
    }
    const impMatch = t.match(/^import\s+(.+)/);
    if (impMatch) {
      const modules = impMatch[1].split(",").map((part) => part.trim().split(/\s+as\s+/)[0]?.split(".")[0]);
      for (const mod of modules) {
        if (mod && !ALLOWED_IMPORTS.has(mod)) {
          return `Disallowed import: ${mod}`;
        }
      }
    }
  }

  for (const { re, label } of FORBIDDEN_PATTERNS) {
    if (re.test(stripped)) return `${label} detected in Manim script`;
  }

  const playMatches = stripped.match(/self\.play\s*\(/g) || [];
  if (playMatches.length < 2) {
    return `Played too few animations (${playMatches.length}; need at least 2)`;
  }
  if (!/self\.wait\s*\(/.test(stripped)) {
    return "Script missing self.wait()";
  }

  const stack: string[] = [];
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (const ch of stripped) {
    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push(ch);
    } else if (ch in pairs) {
      if (stack.pop() !== pairs[ch]) return "Unbalanced delimiter";
    }
  }
  if (stack.length > 0) return "Unclosed delimiter (truncated output)";

  return null;
}
