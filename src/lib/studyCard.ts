/**
 * Pure Canvas 2D visual study card / cheat-sheet image generator.
 * Replaces text-only flashcards with a crisp shareable PNG combining topic,
 * key bullet takeaways, and optional whiteboard snapshot thumbnail.
 */

export interface StudyCardInput {
  topic: string;
  markdown: string;
  snapshotDataUrl?: string;
  subtitle?: string;
}

function stripInlineMd(line: string): string {
  return line
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\$([^$]+)\$/g, "$1")
    .replace(/^#+\s*/, "")
    .replace(/^[-*]\s+/, "")
    .replace(/^\d+\.\s+/, "")
    .trim();
}

export function extractStudyCardBullets(markdown: string, maxItems = 7): string[] {
  const lines = markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const bulletLines = lines
    .filter((l) => /^([-*]|\d+\.)\s+/.test(l))
    .map(stripInlineMd)
    .filter((l) => l.length >= 6);

  if (bulletLines.length >= 2) {
    return bulletLines.slice(0, maxItems);
  }

  const prose = lines
    .filter((l) => !l.startsWith("#") && !l.startsWith("```") && !/^---+$/.test(l))
    .map(stripInlineMd)
    .filter((l) => l.length >= 10);

  return prose.slice(0, maxItems);
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let curr = "";
  for (const w of words) {
    const candidate = curr ? `${curr} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      curr = candidate;
    } else {
      if (curr) lines.push(curr);
      curr = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (curr && lines.length < maxLines) {
    const rest = words.slice(lines.join(" ").split(/\s+/).filter(Boolean).length).join(" ");
    let last = rest || curr;
    while (ctx.measureText(last).width > maxWidth && last.length > 4) {
      last = last.slice(0, -2) + "…";
    }
    lines.push(last);
  }
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderStudyCardPngDataUrl(input: StudyCardInput): Promise<string | null> {
  if (typeof document === "undefined") return null;

  const bullets = extractStudyCardBullets(input.markdown, 7);
  let boardImg: HTMLImageElement | null = null;
  if (input.snapshotDataUrl && /^data:image\/(jpeg|png|webp);base64,/i.test(input.snapshotDataUrl)) {
    boardImg = await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = input.snapshotDataUrl!;
    });
  }

  const width = 1080;
  const pad = 64;
  const innerW = width - pad * 2;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Measure layout height first so card feels balanced & tight.
  ctx.font = "700 44px system-ui, -apple-system, sans-serif";
  const titleLines = wrapLines(ctx, input.topic || "Study Card", innerW, 2);

  ctx.font = "500 24px system-ui, -apple-system, sans-serif";
  const bulletBlocks = bullets.map((b) => wrapLines(ctx, b, innerW - 56, 3));
  const bulletsHeight = bulletBlocks.reduce((sum, ls) => sum + ls.length * 34 + 28, 0);
  const imgBoxH = boardImg ? Math.min(440, Math.round((boardImg.height / Math.max(1, boardImg.width)) * innerW)) : 0;

  const height = Math.max(
    760,
    pad + 54 + titleLines.length * 54 + 24 + (imgBoxH > 0 ? imgBoxH + 40 : 0) + (bulletsHeight > 0 ? bulletsHeight + 48 : 80) + 92
  );
  canvas.height = height;

  // Clean editorial paper background
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

  // Outer crisp white card
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, 28, 28, width - 56, height - 56, 28);
  ctx.fill();
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Accent bar
  ctx.fillStyle = "#4f46e5";
  roundRect(ctx, pad, pad - 4, 56, 6, 3);
  ctx.fill();

  let y = pad + 32;
  ctx.fillStyle = "#64748b";
  ctx.font = "700 16px system-ui, -apple-system, sans-serif";
  ctx.fillText((input.subtitle || "SYNAP VISUAL STUDY CARD").toUpperCase(), pad, y);
  y += 46;

  ctx.fillStyle = "#0f172a";
  ctx.font = "700 44px system-ui, -apple-system, sans-serif";
  for (const line of titleLines) {
    ctx.fillText(line, pad, y);
    y += 54;
  }
  y += 18;

  // Divider
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(width - pad, y);
  ctx.stroke();
  y += 32;

  // Optional whiteboard visual preview
  if (boardImg && imgBoxH > 0) {
    ctx.save();
    roundRect(ctx, pad, y, innerW, imgBoxH, 18);
    ctx.clip();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(pad, y, innerW, imgBoxH);
    ctx.drawImage(boardImg, pad, y, innerW, imgBoxH);
    ctx.restore();
    roundRect(ctx, pad, y, innerW, imgBoxH, 18);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 2;
    ctx.stroke();
    y += imgBoxH + 40;
  }

  // Key takeaways list
  if (bulletBlocks.length > 0) {
    ctx.fillStyle = "#0f172a";
    ctx.font = "700 16px system-ui, -apple-system, sans-serif";
    ctx.fillText("KEY TAKEAWAYS", pad, y);
    y += 30;

    bulletBlocks.forEach((lines, i) => {
      const boxH = lines.length * 34 + 20;
      ctx.fillStyle = "#f8fafc";
      roundRect(ctx, pad, y - 16, innerW, boxH, 14);
      ctx.fill();

      // Number badge
      ctx.fillStyle = "#eef2ff";
      ctx.beginPath();
      ctx.arc(pad + 26, y + 10, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#4f46e5";
      ctx.font = "700 14px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), pad + 26, y + 15);
      ctx.textAlign = "left";

      ctx.fillStyle = "#1e293b";
      ctx.font = "500 24px system-ui, -apple-system, sans-serif";
      lines.forEach((ln, li) => {
        ctx.fillText(ln, pad + 52, y + 18 + li * 34);
      });
      y += boxH + 12;
    });
  } else {
    ctx.fillStyle = "#64748b";
    ctx.font = "500 24px system-ui, -apple-system, sans-serif";
    ctx.fillText("Generate Notes or Summary to populate takeaways on this card.", pad, y + 20);
  }

  // Footer
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 16px system-ui, -apple-system, sans-serif";
  ctx.fillText(`Synap AI · ${new Date().toLocaleDateString()}`, pad, height - pad + 4);

  return canvas.toDataURL("image/png");
}
