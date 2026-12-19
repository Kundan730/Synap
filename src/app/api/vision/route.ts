import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { geminiVisionDescribe, getGeminiApiKey } from "@/lib/gemini";
import { guardApiRequestAsync, publicErrorMessage } from "@/lib/security";

export const maxDuration = 60;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const VISION_SYSTEM_PROMPT = `You describe educational images in a way that a tutor can use as context.

Given an image (a diagram, screenshot, handwritten note, photo of a textbook page, equation, etc.), produce:

1. A 1-line caption of what the image shows.
2. A detailed description (3-6 bullet points) of the visible content — text, equations, key diagram elements, labels, anything notable.
3. If the image contains questions or problems, transcribe them precisely.

Output as plain markdown. No code fences, no preamble.`;

function isValidImageMagic(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return true;
  // WebP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }
  return false;
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const blocked = await guardApiRequestAsync(
    req,
    { bucket: "vision", limit: 20, windowMs: 60_000 },
    auth.session.uid
  );
  if (blocked) return blocked;

  try {
    if (!getGeminiApiKey()) {
      return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
    }

    const form = await req.formData();
    const entry = form.get("image");
    if (!(entry instanceof File)) {
      return NextResponse.json({ error: "No image provided" }, { status: 400 });
    }
    const image = entry;
    if (image.size === 0 || image.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: `Image too large (max ${MAX_IMAGE_BYTES} bytes)` },
        { status: 413 }
      );
    }
    if (!image.type.startsWith("image/")) {
      return NextResponse.json({ error: "File is not an image" }, { status: 400 });
    }

    const buf = Buffer.from(await image.arrayBuffer());
    if (!isValidImageMagic(buf)) {
      return NextResponse.json({ error: "Unsupported or invalid image data" }, { status: 400 });
    }

    const description = (
      await geminiVisionDescribe({
        base64Data: buf.toString("base64"),
        mimeType: image.type,
        systemInstruction: VISION_SYSTEM_PROMPT,
      })
    ).trim();

    if (!description) {
      return NextResponse.json({ error: "Empty response from vision model" }, { status: 502 });
    }

    return NextResponse.json({ description });
  } catch (e) {
    console.error("/api/vision error:", e);
    return NextResponse.json(
      { error: publicErrorMessage(e, "Image analysis failed") },
      { status: 500 }
    );
  }
}
