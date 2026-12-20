// Minimal Gemini client over plain fetch (no SDK). Server only: it reads GEMINI_API_KEY.
//
// Beyond "send a prompt", it does two jobs:
//  1. Cope with the free tier. Short rate limits are waited out, and if a model
//     is missing or out of quota the next free model in the list is tried.
//  2. Turn every failure into a message that is safe and useful to show a user.

export type Role = "translate" | "humanize";

export type GeminiErrorKind =
  | "config" // missing or invalid API key
  | "unavailable" // this model can't be used with this key (404, no access)
  | "quota" // the daily free quota is used up
  | "rate" // per-minute limit
  | "blocked" // safety filter
  | "truncated" // the answer hit the token limit
  | "upstream" // Gemini overloaded, unreachable or returned junk
  | "aborted"; // the caller cancelled

export class GeminiError extends Error {
  readonly kind: GeminiErrorKind;
  readonly status?: number;
  constructor(message: string, kind: GeminiErrorKind, status?: number) {
    super(message);
    this.name = "GeminiError";
    this.kind = kind;
    this.status = status;
  }
}

// Free-tier models, checked against Google's pricing page in December 2026.
// The first entry of each list is used; the rest are fallbacks.
const DEFAULT_MODELS: Record<Role, string[]> = {
  translate: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"],
  humanize: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"],
};

/** Models to try for a role, best first. GEMINI_MODEL / GEMINI_TRANSLATE_MODEL go to the front. */
export function candidateModels(role: Role): string[] {
  const override =
    role === "translate"
      ? process.env.GEMINI_TRANSLATE_MODEL || process.env.GEMINI_MODEL
      : process.env.GEMINI_MODEL;
  const list = override?.trim() ? [override.trim(), ...DEFAULT_MODELS[role]] : DEFAULT_MODELS[role];
  return [...new Set(list)];
}

const apiBase = () =>
  (process.env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");

const REQUEST_TIMEOUT_MS = 90_000;
const MAX_OUTPUT_TOKENS = 16_384;
const MAX_TRANSIENT_RETRIES = 2;
const MAX_RATE_WAIT_MS = 20_000;

export interface GenerateOptions {
  role: Role;
  system: string;
  prompt: string;
  signal?: AbortSignal;
  /** Test hook: replaces the real wait between retries. */
  sleep?: (ms: number) => Promise<void>;
}

// Models that answered "not found" or "no access". Skipped for the life of this
// server instance so we don't waste a request on them every time.
const deadModels = new Set<string>();
export function resetModelMemory(): void {
  deadModels.clear();
}

export async function generate(opts: GenerateOptions): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("The server is missing GEMINI_API_KEY.", "config");

  const all = candidateModels(opts.role);
  const alive = all.filter((m) => !deadModels.has(m));
  const order = alive.length > 0 ? alive : all;
  const failures: GeminiError[] = [];

  for (const model of order) {
    try {
      return await callModel(model, key, opts);
    } catch (e) {
      if (!(e instanceof GeminiError)) throw e;
      // These would fail the same way on any model, so stop here.
      if (e.kind === "config" || e.kind === "blocked" || e.kind === "truncated" || e.kind === "aborted") throw e;
      if (e.kind === "unavailable") deadModels.add(model);
      console.warn(`[gemini] ${model}: ${e.kind}${e.status ? ` (${e.status})` : ""}: ${e.message}`);
      failures.push(e);
    }
  }
  throw summarize(failures);
}

function summarize(failures: GeminiError[]): GeminiError {
  if (failures.length > 0 && failures.every((f) => f.kind === "unavailable")) {
    return new GeminiError(
      "None of the Gemini models are available to this API key. Set GEMINI_MODEL to a model that Google AI Studio lists for your key.",
      "unavailable",
    );
  }
  if (failures.some((f) => f.kind === "quota")) {
    return new GeminiError("Today's free Gemini quota is used up. It resets once a day. Try again later.", "quota");
  }
  return failures[failures.length - 1] ?? new GeminiError("No Gemini model could be reached.", "upstream");
}

// ---------------------------------------------------------------------------

interface GenerateResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

interface ApiErrorBody {
  error?: {
    message?: string;
    details?: Array<{
      retryDelay?: string;
      violations?: Array<{ quotaId?: string; quotaValue?: string | number }>;
    }>;
  };
}

interface ApiError {
  status: number;
  message: string;
  retryAfterMs?: number;
  /** A daily quota, or a quota of zero: waiting a minute won't help. */
  exhausted: boolean;
}

async function readApiError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody = {};
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    /* not JSON */
  }
  const message = body.error?.message ?? res.statusText ?? "";
  let retryAfterMs: number | undefined;
  let exhausted = /limit:\s*0\b/.test(message);

  for (const d of body.error?.details ?? []) {
    const m = d.retryDelay?.match(/^([\d.]+)s$/);
    if (m) retryAfterMs = Math.ceil(Number.parseFloat(m[1]) * 1000);
    for (const v of d.violations ?? []) {
      if (/PerDay/i.test(String(v.quotaId ?? "")) || String(v.quotaValue) === "0") exhausted = true;
    }
  }
  const header = Number(res.headers.get("retry-after"));
  if (retryAfterMs === undefined && Number.isFinite(header) && header > 0) retryAfterMs = header * 1000;

  return { status: res.status, message, retryAfterMs, exhausted };
}

function readAnswer(data: GenerateResponse): string {
  const block = data.promptFeedback?.blockReason;
  if (block) {
    throw new GeminiError(`Gemini's safety filter blocked this text (${block}). Try different wording.`, "blocked");
  }
  const candidate = data.candidates?.[0];
  const reason = candidate?.finishReason;
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("");

  if (reason === "MAX_TOKENS") {
    throw new GeminiError("This step ran out of room for its answer. Try a shorter text.", "truncated");
  }
  if (reason && reason !== "STOP") {
    throw new GeminiError(`Gemini stopped before finishing (${reason}). Try different wording.`, "blocked");
  }
  if (!text.trim()) throw new GeminiError("Gemini returned an empty answer.", "upstream");
  return text;
}

const shorten = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
const backoff = (attempt: number) => 1500 * attempt * attempt; // 1.5s, then 6s
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function combine(...signals: Array<AbortSignal | undefined>): AbortSignal {
  return AbortSignal.any(signals.filter((s): s is AbortSignal => Boolean(s)));
}

// Gemini 3 models accept a thinking level. "low" keeps translation fast. Older
// models use a different setting, so we only send it to gemini-3* models and
// drop it if the API complains.
const thinkingLevel = () => (process.env.GEMINI_THINKING_LEVEL || "low").trim().toLowerCase();
const wantsThinking = (model: string) => /^gemini-3/.test(model) && thinkingLevel() !== "off";

async function callModel(model: string, key: string, opts: GenerateOptions): Promise<string> {
  const sleep = opts.sleep ?? realSleep;
  const url = `${apiBase()}/models/${encodeURIComponent(model)}:generateContent`;
  let withThinking = wantsThinking(model);
  let transient = 0;
  let rateWaits = 0;

  for (;;) {
    if (opts.signal?.aborted) throw new GeminiError("Stopped.", "aborted");

    const body = {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
      generationConfig: {
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        ...(withThinking ? { thinkingConfig: { thinkingLevel: thinkingLevel() } } : {}),
      },
    };

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: combine(opts.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)),
      });
    } catch {
      if (opts.signal?.aborted) throw new GeminiError("Stopped.", "aborted");
      if (transient < MAX_TRANSIENT_RETRIES) {
        transient += 1;
        await sleep(backoff(transient));
        continue;
      }
      throw new GeminiError("Couldn't reach Gemini. Try again in a moment.", "upstream");
    }

    if (res.ok) return readAnswer((await res.json()) as GenerateResponse);

    const err = await readApiError(res);

    if (err.status === 400) {
      if (withThinking && /thinking/i.test(err.message)) {
        withThinking = false; // this model doesn't take the setting; retry without it
        continue;
      }
      if (/api key/i.test(err.message)) {
        throw new GeminiError("Gemini rejected the API key. Check GEMINI_API_KEY.", "config", 400);
      }
      throw new GeminiError(`Gemini rejected the request: ${shorten(err.message)}`, "upstream", 400);
    }
    if (err.status === 401 || err.status === 403) {
      if (/api[ _]?key/i.test(err.message)) {
        throw new GeminiError("Gemini rejected the API key. Check GEMINI_API_KEY.", "config", err.status);
      }
      throw new GeminiError(`This key can't use ${model}.`, "unavailable", err.status);
    }
    if (err.status === 404) {
      throw new GeminiError(`${model} isn't available to this key.`, "unavailable", 404);
    }
    if (err.status === 429) {
      if (err.exhausted) {
        throw new GeminiError(`The free quota for ${model} is used up for now.`, "quota", 429);
      }
      const wait = err.retryAfterMs ?? 8_000;
      if (rateWaits < 1 && wait <= MAX_RATE_WAIT_MS) {
        rateWaits += 1;
        await sleep(wait + 250);
        continue;
      }
      throw new GeminiError("Gemini's free-tier rate limit is busy. Wait a minute and try again.", "rate", 429);
    }
    if (err.status >= 500) {
      if (transient < MAX_TRANSIENT_RETRIES) {
        transient += 1;
        await sleep(backoff(transient));
        continue;
      }
      throw new GeminiError("Gemini is overloaded right now. Try again in a moment.", "upstream", err.status);
    }
    throw new GeminiError(`Gemini returned an error (${err.status}).`, "upstream", err.status);
  }
}
