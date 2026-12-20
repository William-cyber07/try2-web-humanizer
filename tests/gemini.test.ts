import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GeminiError, candidateModels, generate, resetModelMemory } from "../lib/gemini";

const answer = (text: string, finishReason = "STOP") =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason }] }), { status: 200 });

const apiError = (status: number, message: string, details?: unknown[]) =>
  new Response(JSON.stringify({ error: { code: status, message, details } }), { status });

const sleep = vi.fn(async (_ms: number) => {});
const base = { role: "translate" as const, system: "sys", prompt: "hello", sleep };

let fetchMock: ReturnType<typeof vi.fn>;
const urlOf = (i: number) => String(fetchMock.mock.calls[i][0]);
const bodyOf = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body as string);

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_TRANSLATE_MODEL;
  delete process.env.GEMINI_THINKING_LEVEL;
  resetModelMemory();
  sleep.mockClear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("which models are used", () => {
  it("translates on a Flash-Lite model and rewrites on Flash", () => {
    expect(candidateModels("translate")[0]).toBe("gemini-3.5-flash-lite");
    expect(candidateModels("humanize")[0]).toBe("gemini-3.8-flash");
  });

  it("GEMINI_MODEL goes first for both jobs, GEMINI_TRANSLATE_MODEL only for translating", () => {
    process.env.GEMINI_MODEL = "my-model";
    expect(candidateModels("translate")[0]).toBe("my-model");
    expect(candidateModels("humanize")[0]).toBe("my-model");

    process.env.GEMINI_TRANSLATE_MODEL = "my-translator";
    expect(candidateModels("translate")[0]).toBe("my-translator");
    expect(candidateModels("humanize")[0]).toBe("my-model");
  });
});

describe("a normal request", () => {
  it("sends the key in a header, the prompt, and a low thinking level", async () => {
    fetchMock.mockResolvedValueOnce(answer("Hallo"));
    expect(await generate(base)).toBe("Hallo");

    expect(urlOf(0)).toContain("/models/gemini-3.5-flash-lite:generateContent");
    expect(urlOf(0)).not.toContain("key="); // the key must not travel in the URL
    expect(fetchMock.mock.calls[0][1].headers["x-goog-api-key"]).toBe("test-key");
    const body = bodyOf(0);
    expect(body.systemInstruction.parts[0].text).toBe("sys");
    expect(body.contents[0].parts[0].text).toBe("hello");
    expect(body.generationConfig.thinkingConfig.thinkingLevel).toBe("low");
  });

  it("fails clearly when the key is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(generate(base)).rejects.toMatchObject({ kind: "config" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does nothing if the caller already cancelled", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(generate({ ...base, signal: ac.signal })).rejects.toMatchObject({ kind: "aborted" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("when a model can't be used", () => {
  it("moves to the next model on 404 and remembers the dead one", async () => {
    fetchMock.mockResolvedValueOnce(apiError(404, "models/gemini-3.5-flash-lite is not found"));
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
    expect(urlOf(1)).toContain("gemini-3.1-flash-lite");

    fetchMock.mockResolvedValueOnce(answer("again"));
    expect(await generate(base)).toBe("again");
    expect(urlOf(2)).toContain("gemini-3.1-flash-lite"); // didn't retry the dead model
  });

  it("moves on when a model has a daily quota of zero for this key", async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(429, "You exceeded your current quota, limit: 0", [
        { violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "0" }] },
      ]),
    );
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
    expect(sleep).not.toHaveBeenCalled(); // no point waiting out a daily quota
  });

  it("says so plainly when every model is out of quota", async () => {
    fetchMock.mockImplementation(async () =>
      apiError(429, "quota", [{ violations: [{ quotaId: "RequestsPerDay-FreeTier" }] }]),
    );
    await expect(generate(base)).rejects.toMatchObject({ kind: "quota", message: expect.stringMatching(/resets once a day/) });
  });

  it("points at GEMINI_MODEL when no model is available to the key", async () => {
    fetchMock.mockImplementation(async () => apiError(404, "not found"));
    await expect(generate(base)).rejects.toMatchObject({
      kind: "unavailable",
      message: expect.stringContaining("GEMINI_MODEL"),
    });
  });

  it("does not try other models when the key itself is rejected", async () => {
    fetchMock.mockResolvedValueOnce(apiError(400, "API key not valid. Please pass a valid API key."));
    await expect(generate(base)).rejects.toMatchObject({ kind: "config" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("rate limits and outages", () => {
  it("waits out a short per-minute limit, then succeeds", async () => {
    fetchMock.mockResolvedValueOnce(apiError(429, "slow down", [{ retryDelay: "3s" }]));
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
    expect(sleep).toHaveBeenCalledWith(3250);
    expect(urlOf(1)).toBe(urlOf(0)); // same model, not a fallback
  });

  it("retries a 503 twice with growing waits", async () => {
    fetchMock.mockResolvedValueOnce(apiError(503, "overloaded"));
    fetchMock.mockResolvedValueOnce(apiError(503, "overloaded"));
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1500, 6000]);
  });

  it("gives up with a friendly message when everything keeps failing", async () => {
    fetchMock.mockImplementation(async () => apiError(503, "overloaded"));
    await expect(generate(base)).rejects.toMatchObject({ kind: "upstream", message: expect.stringMatching(/overloaded/i) });
  });

  it("treats a network failure like a transient error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
  });
});

describe("odd answers", () => {
  it("retries without the thinking setting when the model rejects it", async () => {
    fetchMock.mockResolvedValueOnce(apiError(400, "Thinking level is not supported for this model"));
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
    expect(bodyOf(0).generationConfig.thinkingConfig).toBeDefined();
    expect(bodyOf(1).generationConfig.thinkingConfig).toBeUndefined();
  });

  it("can switch thinking off entirely with GEMINI_THINKING_LEVEL=off", async () => {
    process.env.GEMINI_THINKING_LEVEL = "off";
    fetchMock.mockResolvedValueOnce(answer("ok"));
    await generate(base);
    expect(bodyOf(0).generationConfig.thinkingConfig).toBeUndefined();
  });

  it("refuses to pass on a truncated answer", async () => {
    fetchMock.mockResolvedValueOnce(answer("half a sent", "MAX_TOKENS"));
    await expect(generate(base)).rejects.toMatchObject({ kind: "truncated" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a safety block", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }), { status: 200 }));
    await expect(generate(base)).rejects.toMatchObject({ kind: "blocked" });
  });

  it("moves on from an empty answer", async () => {
    fetchMock.mockResolvedValueOnce(answer("   "));
    fetchMock.mockResolvedValueOnce(answer("ok"));
    expect(await generate(base)).toBe("ok");
  });

  it("uses GeminiError so callers can tell failures apart", async () => {
    fetchMock.mockResolvedValueOnce(answer("x", "MAX_TOKENS"));
    await expect(generate(base)).rejects.toBeInstanceOf(GeminiError);
  });
});
