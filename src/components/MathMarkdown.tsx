"use client";

import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { stripStructuredMarkup } from "@/lib/sanitizeText";

export default function MathMarkdown({ children }: { children: string }) {
  const cleaned = stripStructuredMarkup(children);
  if (!cleaned) return null;
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath]}
      rehypePlugins={[[rehypeKatex, { throwOnError: false, trust: false, strict: "ignore" }]]}
    >
      {cleaned}
    </ReactMarkdown>
  );
}
