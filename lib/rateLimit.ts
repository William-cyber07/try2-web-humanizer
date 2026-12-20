// Daily run limits: one cap per signed-in user and one for everyone together, so
// nobody can drain the free Gemini quota. (Anyone can create an account, so the
// per-user cap alone would not be enough; the global cap is the safety net.)
//
// Counters live in Upstash Redis when UPSTASH_REDIS_REST_URL / _TOKEN are set.
// That is exact and shared by every serverless instance. Without it they live in
// memory, which is only best effort: each instance counts on its own.

export interface Store {
  incr(key: string, ttlSeconds: number): Promise<number>;
  decr(key: string): Promise<void>;
}

export type RunQuota =
  | { ok: true; remaining: number; limit: number }
  | { ok: false; reason: "user" | "global"; limit: number; resetAt: string };

const TTL_SECONDS = 60 * 60 * 48;

export class MemoryStore implements Store {
  private entries = new Map<string, { n: number; expires: number }>();

  async incr(key: string, ttlSeconds: number): Promise<number> {
    const now = Date.now();
    this.sweep(now);
    const current = this.entries.get(key);
    const live = current && current.expires > now ? current : undefined;
    const n = (live?.n ?? 0) + 1;
    this.entries.set(key, { n, expires: live?.expires ?? now + ttlSeconds * 1000 });
    return n;
  }

  async decr(key: string): Promise<void> {
    const current = this.entries.get(key);
    if (current && current.n > 0) current.n -= 1;
  }

  private sweep(now: number): void {
    if (this.entries.size < 500) return;
    for (const [key, entry] of this.entries) if (entry.expires <= now) this.entries.delete(key);
  }
}

export class UpstashStore implements Store {
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  private async pipeline(commands: Array<Array<string | number>>): Promise<Array<{ result?: unknown }>> {
    const res = await fetch(`${this.url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) throw new Error(`Upstash answered ${res.status}`);
    return (await res.json()) as Array<{ result?: unknown }>;
  }

  async incr(key: string, ttlSeconds: number): Promise<number> {
    const out = await this.pipeline([
      ["INCR", key],
      ["EXPIRE", key, ttlSeconds],
    ]);
    const n = Number(out[0]?.result);
    if (!Number.isFinite(n)) throw new Error("Upstash returned no count");
    return n;
  }

  async decr(key: string): Promise<void> {
    await this.pipeline([["DECR", key]]);
  }
}

/** Uses the shared store, and quietly falls back to memory if it is unreachable. */
export class FallbackStore implements Store {
  private warned = false;
  constructor(
    private readonly primary: Store,
    private readonly backup: Store,
  ) {}

  async incr(key: string, ttlSeconds: number): Promise<number> {
    try {
      return await this.primary.incr(key, ttlSeconds);
    } catch (e) {
      this.warn(e);
      return this.backup.incr(key, ttlSeconds);
    }
  }

  async decr(key: string): Promise<void> {
    try {
      await this.primary.decr(key);
    } catch (e) {
      this.warn(e);
      await this.backup.decr(key);
    }
  }

  private warn(e: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn("[rateLimit] Upstash unavailable, counting in memory instead:", e instanceof Error ? e.message : e);
  }
}

const globalForMemory = globalThis as typeof globalThis & { __humanizeMemory?: MemoryStore };

function defaultStore(): Store {
  globalForMemory.__humanizeMemory ??= new MemoryStore(); // survives hot reloads in dev
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token
    ? new FallbackStore(new UpstashStore(url, token), globalForMemory.__humanizeMemory)
    : globalForMemory.__humanizeMemory;
}

function intFromEnv(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const runLimits = () => ({
  perUser: intFromEnv("DAILY_RUN_LIMIT", 10),
  global: intFromEnv("GLOBAL_DAILY_LIMIT", 100),
});

/** Counts one run for this user. Returns ok: false (and counts nothing) when a cap is hit. */
export async function consumeRun(
  uid: string,
  store: Store = defaultStore(),
  now: Date = new Date(),
): Promise<RunQuota> {
  const { perUser, global } = runLimits();
  const day = now.toISOString().slice(0, 10); // UTC date, so the window resets at midnight UTC
  const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
  const userKey = `humanizeai:u:${uid}:${day}`;
  const globalKey = `humanizeai:g:${day}`;

  const used = await store.incr(userKey, TTL_SECONDS);
  if (used > perUser) {
    await store.decr(userKey);
    return { ok: false, reason: "user", limit: perUser, resetAt };
  }

  const total = await store.incr(globalKey, TTL_SECONDS);
  if (total > global) {
    await store.decr(globalKey);
    await store.decr(userKey); // don't charge the user for a run that never happened
    return { ok: false, reason: "global", limit: global, resetAt };
  }

  return { ok: true, remaining: perUser - used, limit: perUser };
}
