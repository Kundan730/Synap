export const DEFAULT_SESSION_TITLE = "General Learning";

type SessionMessage = {
  role?: unknown;
  text?: unknown;
};

type SessionStateLike = Record<string, unknown>;

const GENERIC_TITLES = new Set([
  "general learning",
  "general",
  "untitled session",
  "new session",
]);

const TITLE_STOP_WORDS = new Set(
  [
    "a an and are as at be because been being but by can could did do does doing for from get give go has have how i if in into is it its just let like me more most my need of on or our please so some something tell than that the their them then there these they this those to up us was we were what when where which who why will with would you your",
    "again also answer answers build make create draw explain help learn make show teach write generate regenerate understand continue next quiz test question questions step steps works work session topic out",
  ].join(" ").split(" ")
);

function asState(value: unknown): SessionStateLike {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as SessionStateLike)
    : {};
}

function getMessages(state: SessionStateLike): SessionMessage[] {
  return Array.isArray(state.messages)
    ? (state.messages.filter((message) => message && typeof message === "object") as SessionMessage[])
    : [];
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isDefaultSessionTitle(title: string | null | undefined): boolean {
  return !title?.trim() || GENERIC_TITLES.has(normalizeForMatch(title));
}

function titleWasCopiedFromPrompt(title: string, messages: SessionMessage[]): boolean {
  const normalizedTitle = normalizeForMatch(title);
  if (!normalizedTitle) return false;

  return messages.some((message) => {
    if (message.role !== "user" || typeof message.text !== "string") return false;
    const prompt = normalizeForMatch(message.text);
    return prompt === normalizedTitle || prompt.startsWith(normalizedTitle);
  });
}

export function isLikelyAutoSessionTitle(title: string | null | undefined, stateValue: unknown): boolean {
  return isDefaultSessionTitle(title) || titleWasCopiedFromPrompt(title ?? "", getMessages(asState(stateValue)));
}

export function shouldAutoGenerateSessionTitle(title: string | null | undefined, stateValue: unknown): boolean {
  const state = asState(stateValue);
  return typeof state.topicAuto === "boolean"
    ? state.topicAuto
    : isLikelyAutoSessionTitle(title, state);
}

export function shouldGenerateContextTitle(
  stateValue: unknown,
  currentTitle?: string | null
): boolean {
  const state = asState(stateValue);
  if (
    !shouldAutoGenerateSessionTitle(currentTitle ?? (typeof state.topic === "string" ? state.topic : null), state) ||
    getMessages(state).length === 0
  ) {
    return false;
  }
  if (state.topicAiGenerated !== true) return true;

  const generatedAt = Number(state.topicAiGeneratedAtMessageCount);
  return !Number.isFinite(generatedAt) || getMessages(state).length >= generatedAt + 8;
}

function cleanTitleCandidate(raw: string): string {
  let value = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/^\s*[-*>]+\s*/gm, "")
    .replace(/[`*_~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const prefixes = [
    /^(?:hey|hi|hello)[,\s]+/i,
    /^(?:can|could|would) you\s+/i,
    /^(?:please\s+)?(?:i want to|i would like to)\s+(?:learn|understand|know)(?: about)?\s+/i,
    /^(?:please\s+)?i need help with\s+/i,
    /^(?:please\s+)?(?:teach|explain|describe|summarize|draw|make|create|build|show|write|generate|regenerate|help)\s+(?:me\s+)?(?:(?:to understand|about)\s+)?(?:(?:a|an|the)\s+)?/i,
    /^(?:please\s+)?tell me about\s+/i,
    /^(?:what|who|why|how|when|where)\s+(?:is|are|was|were|does|do|did|can|should)\s+(?:the\s+)?/i,
    /^(?:a|an|the)\s+/i,
  ];

  for (let pass = 0; pass < 4; pass += 1) {
    const previous = value;
    for (const prefix of prefixes) value = value.replace(prefix, "").trim();
    if (value === previous) break;
  }

  value = value
    .replace(/\s+(?:step by step|in detail|for beginners|please|thanks)[.!?]*$/i, "")
    .replace(/[\s.!?,:;]+$/g, "")
    .trim();

  if (value.length > 72) {
    const clipped = value.slice(0, 72);
    value = clipped.slice(0, clipped.lastIndexOf(" ") > 36 ? clipped.lastIndexOf(" ") : 72).trim();
  }

  return value;
}

function candidateScore(title: string, sourceWeight: number, termFrequency: Map<string, number>) {
  const tokens = title.match(/[A-Za-z][A-Za-z0-9+#.-]*|\d+(?:-[A-Za-z0-9]+)*/g) ?? [];
  const informativeTokens = tokens.filter((token) => {
    const normalized = token.toLowerCase();
    const isAcronym = token.length > 1 && token === token.toUpperCase();
    return !TITLE_STOP_WORDS.has(normalized) && (token.length >= 3 || isAcronym || /\d/.test(token) || /[+#]/.test(token));
  });
  const distinctTokens = new Set(informativeTokens.map((token) => token.toLowerCase()));
  if (distinctTokens.size === 0) return Number.NEGATIVE_INFINITY;

  const contextBonus = Array.from(distinctTokens).reduce(
    (sum, token) => sum + Math.min(3, Math.max(0, (termFrequency.get(token) ?? 0) - 1)) * 1.25,
    0
  );
  return sourceWeight + informativeTokens.length * 2 + distinctTokens.size + contextBonus;
}

function sentenceFragments(value: string): string[] {
  return value
    .split(/(?:[.!?]+\s+|\n+|;\s+)/)
    .map((fragment) => fragment.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeTitleCasing(title: string): string {
  const withInitial = title.charAt(0).toLocaleUpperCase() + title.slice(1);
  const acronyms: Record<string, string> = {
    ai: "AI",
    api: "API",
    css: "CSS",
    html: "HTML",
    http: "HTTP",
    javascript: "JavaScript",
    js: "JS",
    json: "JSON",
    python: "Python",
    react: "React",
    sql: "SQL",
    tcp: "TCP",
    typescript: "TypeScript",
  };
  return withInitial.replace(/\b(ai|api|css|html|http|javascript|js|json|python|react|sql|tcp|typescript)\b/gi, (word) => acronyms[word.toLowerCase()] ?? word);
}

export function deriveSessionTitle(
  currentTitle: string | null | undefined,
  stateValue: unknown,
  fallbackTitle?: string | null,
  forceContextual = false
): string {
  const state = asState(stateValue);
  const messages = getMessages(state);
  const userMessages = messages.filter(
    (message) => message.role === "user" && typeof message.text === "string" && message.text.trim()
  );

  const current = currentTitle?.trim() ?? "";
  const fallback = fallbackTitle?.trim() ?? "";
  if (!forceContextual) {
    if (!isDefaultSessionTitle(current) && !titleWasCopiedFromPrompt(current, messages)) return current.slice(0, 80);
    if (!isDefaultSessionTitle(fallback) && !titleWasCopiedFromPrompt(fallback, messages)) return fallback.slice(0, 80);
  }

  const userCorpus = userMessages.map((message) => message.text as string).join(" ");
  const termFrequency = new Map<string, number>();
  for (const token of userCorpus.match(/[A-Za-z][A-Za-z0-9+#.-]*|\d+(?:-[A-Za-z0-9]+)*/g) ?? []) {
    const normalized = token.toLowerCase();
    if (!TITLE_STOP_WORDS.has(normalized)) termFrequency.set(normalized, (termFrequency.get(normalized) ?? 0) + 1);
  }

  const candidates: Array<{ title: string; weight: number }> = [];
  for (const message of userMessages) {
    for (const fragment of sentenceFragments(message.text as string)) {
      candidates.push({ title: cleanTitleCandidate(fragment), weight: 0 });
    }
  }

  const addContextCandidate = (value: unknown, weight: number) => {
    if (typeof value !== "string" || !value.trim()) return;
    for (const fragment of sentenceFragments(value)) {
      candidates.push({ title: cleanTitleCandidate(fragment), weight });
    }
  };

  const summaryHeading = typeof state.summaryMd === "string"
    ? state.summaryMd.match(/^#{1,3}\s+(.+)$/m)?.[1]
    : undefined;
  const notesHeading = typeof state.notesMd === "string"
    ? state.notesMd.match(/^#{1,3}\s+(.+)$/m)?.[1]
    : undefined;
  addContextCandidate(summaryHeading, 10);
  addContextCandidate(notesHeading, 8);

  const quizData = asState(state.quizData);
  addContextCandidate(quizData.question, 3);

  const best = candidates
    .filter((candidate) => candidate.title)
    .map((candidate) => ({
      ...candidate,
      score: candidateScore(candidate.title, candidate.weight, termFrequency),
    }))
    .sort((a, b) => b.score - a.score)[0];

  if (best && Number.isFinite(best.score)) return normalizeTitleCasing(best.title);
  if (!isDefaultSessionTitle(current)) return current.slice(0, 80);
  if (!isDefaultSessionTitle(fallback)) return fallback.slice(0, 80);
  return DEFAULT_SESSION_TITLE;
}
