export const SAFE_YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  channel: string;
  duration?: string;
  thumbnail: string;
}

export function isValidYouTubeId(id: string): boolean {
  return SAFE_YOUTUBE_ID_RE.test(id.trim());
}

/**
 * Extract an 11-character YouTube video ID from a watch URL, youtu.be link,
 * embed/shorts/live path, or raw 11-char ID. Returns "" if not recognized.
 */
export function extractYouTubeId(input: string): string {
  const trimmed = (input || "").trim();
  if (!trimmed) return "";
  if (SAFE_YOUTUBE_ID_RE.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^(?:www|m|music)\./, "").toLowerCase();
    if (host === "youtu.be") {
      const id = url.pathname.slice(1).split("/")[0] || "";
      return SAFE_YOUTUBE_ID_RE.test(id) ? id : "";
    }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const v = url.searchParams.get("v");
      if (v && SAFE_YOUTUBE_ID_RE.test(v)) return v;
      const m = url.pathname.match(/\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})(?:[/?#]|$)/);
      if (m) return m[1];
    }
  } catch {
    // Non-URL input — treat as search query or invalid ID
  }
  return "";
}

function extractTextField(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const obj = node as Record<string, unknown>;
  if (typeof obj.simpleText === "string") return obj.simpleText.trim();
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) =>
        r && typeof r === "object" && typeof (r as Record<string, unknown>).text === "string"
          ? ((r as Record<string, unknown>).text as string)
          : ""
      )
      .join("")
      .trim();
  }
  return "";
}

function extractJsonObjectAfter(html: string, markers: string[]): string | null {
  for (const marker of markers) {
    const startIdx = html.indexOf(marker);
    if (startIdx === -1) continue;
    const objStart = html.indexOf("{", startIdx + marker.length);
    if (objStart === -1) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = objStart; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          return html.slice(objStart, i + 1);
        }
      }
    }
  }
  return null;
}

function collectVideoRenderers(
  node: unknown,
  out: Array<Record<string, unknown>>,
  seen: Set<string>,
  limit: number,
  depth = 0
): void {
  if (out.length >= limit || depth > 24 || !node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, seen, limit, depth + 1);
      if (out.length >= limit) return;
    }
    return;
  }
  const obj = node as Record<string, unknown>;
  if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
    const vr = obj.videoRenderer as Record<string, unknown>;
    const id = typeof vr.videoId === "string" ? vr.videoId.trim() : "";
    if (SAFE_YOUTUBE_ID_RE.test(id) && !seen.has(id) && !vr.upcomingEventData) {
      seen.add(id);
      out.push(vr);
    }
    return;
  }
  for (const key of Object.keys(obj)) {
    if (key === "trackingParams" || key === "responseContext") continue;
    collectVideoRenderers(obj[key], out, seen, limit, depth + 1);
    if (out.length >= limit) return;
  }
}

/**
 * Pure parser for YouTube search results HTML (`ytInitialData`).
 */
export function parseYtInitialDataSearch(html: string, maxResults = 6): YouTubeSearchResult[] {
  const cap = Math.max(1, Math.min(20, maxResults));
  const rawJson = extractJsonObjectAfter(html, [
    "var ytInitialData = ",
    'window["ytInitialData"] = ',
    "ytInitialData = ",
  ]);
  if (!rawJson) return [];

  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch {
    return [];
  }

  const renderers: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  collectVideoRenderers(data, renderers, seen, cap);

  const results: YouTubeSearchResult[] = [];
  for (const vr of renderers) {
    const videoId = typeof vr.videoId === "string" ? vr.videoId.trim() : "";
    if (!SAFE_YOUTUBE_ID_RE.test(videoId)) continue;
    const title = extractTextField(vr.title);
    if (!title) continue;
    const channel =
      extractTextField(vr.ownerText) ||
      extractTextField(vr.longBylineText) ||
      extractTextField(vr.shortBylineText) ||
      "YouTube";
    const duration = extractTextField(vr.lengthText) || undefined;
    results.push({
      videoId,
      title,
      channel,
      ...(duration ? { duration } : {}),
      thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    });
  }
  return results;
}

type EmbedStatus = "embeddable" | "blocked" | "unknown";

async function checkYouTubeEmbeddable(videoId: string): Promise<EmbedStatus> {
  if (!SAFE_YOUTUBE_ID_RE.test(videoId)) return "blocked";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (res.ok) return "embeddable";
    if (res.status === 401 || res.status === 403 || res.status === 404) return "blocked";
    return "unknown";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyYouTubeEmbeddable(videoId: string): Promise<boolean> {
  return (await checkYouTubeEmbeddable(videoId)) === "embeddable";
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

async function searchViaYouTubeApi(
  query: string,
  apiKey: string,
  maxResults: number
): Promise<YouTubeSearchResult[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("type", "video");
    url.searchParams.set("videoEmbeddable", "true");
    url.searchParams.set("safeSearch", "moderate");
    url.searchParams.set("maxResults", String(Math.max(1, Math.min(10, maxResults))));
    url.searchParams.set("q", query);
    url.searchParams.set("key", apiKey);

    const res = await fetch(url.toString(), { signal: controller.signal });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string; channelTitle?: string };
      }>;
    };
    const items = Array.isArray(json.items) ? json.items : [];
    const results: YouTubeSearchResult[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const videoId = item.id?.videoId?.trim() || "";
      if (!SAFE_YOUTUBE_ID_RE.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);
      const title = decodeHtmlEntities(item.snippet?.title?.trim() || "");
      if (!title) continue;
      const channel = decodeHtmlEntities(item.snippet?.channelTitle?.trim() || "YouTube");
      results.push({
        videoId,
        title,
        channel,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      });
    }
    return results;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Search YouTube videos using Data API v3 when YOUTUBE_API_KEY is configured,
 * otherwise falling back to zero-key ytInitialData parsing + oEmbed embed check.
 */
export async function searchYouTubeVideos(
  query: string,
  maxResults = 6
): Promise<YouTubeSearchResult[]> {
  const cleanQuery = (query || "").trim().slice(0, 160);
  if (cleanQuery.length < 2) return [];

  const cap = Math.max(1, Math.min(10, maxResults));
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (apiKey) {
    const apiResults = await searchViaYouTubeApi(cleanQuery, apiKey, cap);
    if (apiResults && apiResults.length > 0) return apiResults;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  let html = "";
  try {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
      cleanQuery
    )}&hl=en`;
    const res = await fetch(searchUrl, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) {
      throw new Error(`YouTube search returned HTTP ${res.status}`);
    }
    html = await res.text();
  } finally {
    clearTimeout(timer);
  }

  const candidates = parseYtInitialDataSearch(html, Math.min(12, cap + 4));
  if (candidates.length === 0) return [];

  const checks = await Promise.all(
    candidates.map(async (item) => ({
      item,
      status: await checkYouTubeEmbeddable(item.videoId),
    }))
  );

  const embeddable = checks.filter((c) => c.status === "embeddable").map((c) => c.item);
  if (embeddable.length > 0) return embeddable.slice(0, cap);

  // If oEmbed itself was unreachable/rate-limited ("unknown"), keep non-blocked hits.
  return checks.filter((c) => c.status !== "blocked").map((c) => c.item).slice(0, cap);
}
