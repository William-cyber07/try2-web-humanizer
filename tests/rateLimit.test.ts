import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FallbackStore, MemoryStore, UpstashStore, consumeRun } from "../lib/rateLimit";

const DAY = new Date("2026-12-13T10:00:00Z");

beforeEach(() => {
  process.env.DAILY_RUN_LIMIT = "3";
  process.env.GLOBAL_DAILY_LIMIT = "100";
});

afterEach(() => {
  delete process.env.DAILY_RUN_LIMIT;
  delete process.env.GLOBAL_DAILY_LIMIT;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("consumeRun (per user)", () => {
  it("counts down, then refuses", async () => {
    const store = new MemoryStore();
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await consumeRun("ama", store, DAY));

    expect(results.slice(0, 3)).toEqual([
      { ok: true, remaining: 2, limit: 3 },
      { ok: true, remaining: 1, limit: 3 },
      { ok: true, remaining: 0, limit: 3 },
    ]);
    expect(results[3]).toMatchObject({ ok: false, reason: "user", limit: 3 });
  });

  it("doesn't let refused attempts pile up", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 3; i++) await consumeRun("ama", store, DAY);
    for (let i = 0; i < 20; i++) await consumeRun("ama", store, DAY); // all refused
    process.env.DAILY_RUN_LIMIT = "4"; // raise the cap: exactly one more run should fit
    expect(await consumeRun("ama", store, DAY)).toMatchObject({ ok: true, remaining: 0 });
  });

  it("keeps users separate", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 3; i++) await consumeRun("ama", store, DAY);
    expect(await consumeRun("kofi", store, DAY)).toMatchObject({ ok: true, remaining: 2 });
  });

  it("starts fresh on the next UTC day and says when the reset is", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 4; i++) await consumeRun("ama", store, new Date("2026-12-13T23:59:00Z"));
    const denied = await consumeRun("ama", store, new Date("2026-12-13T23:59:30Z"));
    expect(denied).toMatchObject({ ok: false, resetAt: "2026-12-14T00:00:00.000Z" });
    expect(await consumeRun("ama", store, new Date("2026-12-14T00:01:00Z"))).toMatchObject({ ok: true, remaining: 2 });
  });
});

describe("consumeRun (everyone together)", () => {
  it("stops at the global cap and doesn't charge the user for the refused run", async () => {
    process.env.DAILY_RUN_LIMIT = "10";
    process.env.GLOBAL_DAILY_LIMIT = "2";
    const store = new MemoryStore();

    expect(await consumeRun("a", store, DAY)).toMatchObject({ ok: true });
    expect(await consumeRun("b", store, DAY)).toMatchObject({ ok: true });
    expect(await consumeRun("c", store, DAY)).toMatchObject({ ok: false, reason: "global", limit: 2 });

    process.env.GLOBAL_DAILY_LIMIT = "3";
    // c's refused attempt was refunded, so this is c's first counted run: 10 - 1 = 9 left.
    expect(await consumeRun("c", store, DAY)).toMatchObject({ ok: true, remaining: 9 });
  });

  it("falls back to the defaults when the env values are junk", async () => {
    process.env.DAILY_RUN_LIMIT = "banana";
    expect(await consumeRun("ama", new MemoryStore(), DAY)).toMatchObject({ ok: true, limit: 10 });
  });
});

describe("UpstashStore", () => {
  function fakeUpstash() {
    const counters = new Map<string, number>();
    const calls: Array<{ url: string; auth: string | null; commands: Array<Array<string | number>> }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const commands = JSON.parse(init.body as string) as Array<Array<string | number>>;
      calls.push({ url, auth: new Headers(init.headers).get("authorization"), commands });
      const results = commands.map(([cmd, key]) => {
        const k = String(key);
        if (cmd === "INCR") counters.set(k, (counters.get(k) ?? 0) + 1);
        if (cmd === "DECR") counters.set(k, (counters.get(k) ?? 0) - 1);
        return { result: cmd === "EXPIRE" ? 1 : counters.get(k) };
      });
      return new Response(JSON.stringify(results), { status: 200 });
    });
    return { fetchMock, calls, counters };
  }

  it("counts through the REST pipeline with the token and a 48 hour expiry", async () => {
    const { fetchMock, calls } = fakeUpstash();
    vi.stubGlobal("fetch", fetchMock);
    const store = new UpstashStore("https://example.upstash.io/", "secret-token");

    expect(await consumeRun("ama", store, DAY)).toMatchObject({ ok: true, remaining: 2 });

    expect(calls[0].url).toBe("https://example.upstash.io/pipeline");
    expect(calls[0].auth).toBe("Bearer secret-token");
    expect(calls[0].commands).toEqual([
      ["INCR", "humanizeai:u:ama:2026-12-13"],
      ["EXPIRE", "humanizeai:u:ama:2026-12-13", 172800],
    ]);
  });

  it("enforces the limit across calls", async () => {
    vi.stubGlobal("fetch", fakeUpstash().fetchMock);
    const store = new UpstashStore("https://example.upstash.io", "t");
    for (let i = 0; i < 3; i++) await consumeRun("ama", store, DAY);
    expect(await consumeRun("ama", store, DAY)).toMatchObject({ ok: false, reason: "user" });
  });

  it("falls back to memory counting when Upstash is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new FallbackStore(new UpstashStore("https://example.upstash.io", "t"), new MemoryStore());

    expect(await consumeRun("ama", store, DAY)).toMatchObject({ ok: true, remaining: 2 });
    expect(await consumeRun("ama", store, DAY)).toMatchObject({ ok: true, remaining: 1 });
    expect(warn).toHaveBeenCalledTimes(1); // warned once, not on every call
  });
});
