import { AuthError, bearerToken, verifyFirebaseToken, type VerifiedUser } from "@/lib/auth";
import { GeminiError, generate } from "@/lib/gemini";
import { MAX_INPUT_CHARS, STAGES, type StageId, type StreamEvent } from "@/lib/pipeline";
import { cleanOutput, promptFor } from "@/lib/prompts";
import { consumeRun } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Four translations plus a rewrite, one after another. 300 s is the Hobby plan's
// maximum with Fluid compute (on by default for new projects). If Vercel ever
// rejects this value on your project, lower it to 60.
export const maxDuration = 300;

const DEADLINE_MS = 280_000; // stop cleanly a little before Vercel would cut us off
const HEARTBEAT_MS = 10_000; // keeps the connection from looking idle during a slow step

function fail(status: number, error: string, extra: Record<string, unknown> = {}) {
  return Response.json({ error, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

function describeError(e: unknown, signal: AbortSignal): string {
  if (signal.aborted) {
    const reason: unknown = signal.reason;
    if (reason instanceof DOMException && reason.name === "TimeoutError") {
      return "This took longer than the server allows. Try a shorter text.";
    }
    return "Stopped.";
  }
  if (e instanceof GeminiError) return e.message;
  console.error("[humanize] unexpected failure:", e);
  return "Something went wrong on the server. Try again.";
}

export async function POST(req: Request): Promise<Response> {
  // 1. Who is asking? Only a valid Firebase login gets any further.
  const token = bearerToken(req);
  if (!token) return fail(401, "Sign in to use HumanizeAI.", { code: "no_token" });

  let user: VerifiedUser;
  try {
    user = await verifyFirebaseToken(token);
  } catch (e) {
    if (e instanceof AuthError) return fail(e.status, e.message, { code: "bad_token" });
    console.error("[humanize] token check crashed:", e);
    return fail(500, "Couldn't check your login. Try again.");
  }

  // 2. Is the server set up?
  if (!process.env.GEMINI_API_KEY) {
    return fail(500, "The server is missing GEMINI_API_KEY. Add it in Vercel, then redeploy.", { code: "no_key" });
  }

  // 3. Is the request sensible?
  const raw = await req.text();
  if (raw.length > 100_000) return fail(413, "That request is too large.");
  let text = "";
  try {
    const body = JSON.parse(raw) as { text?: unknown };
    text = typeof body.text === "string" ? body.text.trim() : "";
  } catch {
    return fail(400, "The request wasn't valid JSON.");
  }
  if (!text) return fail(400, "Paste some text first.");
  if (text.length > MAX_INPUT_CHARS) {
    return fail(
      400,
      `That text is ${text.length.toLocaleString("en-US")} characters. The limit is ${MAX_INPUT_CHARS.toLocaleString("en-US")}.`,
    );
  }

  // 4. Has this user, or everyone together, used up today's runs?
  const quota = await consumeRun(user.uid);
  if (!quota.ok) {
    const mine = quota.reason === "user";
    return fail(
      429,
      mine
        ? `You've used all ${quota.limit} runs for today. They reset at midnight UTC.`
        : "HumanizeAI has reached its daily limit for everyone. Try again after midnight UTC.",
      { code: mine ? "user_limit" : "global_limit", resetAt: quota.resetAt },
    );
  }

  // 5. Run the relay and stream each step back as it finishes.
  const encoder = new TextEncoder();
  const stop = new AbortController();
  const signal = AbortSignal.any([req.signal, stop.signal, AbortSignal.timeout(DEADLINE_MS)]);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: StreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // the browser went away
        }
      };

      const heartbeat = setInterval(() => send({ type: "ping" }), HEARTBEAT_MS);
      const startedAt = Date.now();
      let current: StageId | undefined;

      try {
        send({ type: "ready", remaining: quota.remaining, limit: quota.limit });

        let carry = text;
        for (const stage of STAGES) {
          current = stage.id;
          send({ type: "stage_start", id: stage.id });
          const stageStart = Date.now();

          const { role, system, prompt } = promptFor(stage, carry);
          carry = cleanOutput(await generate({ role, system, prompt, signal }));
          if (!carry) throw new GeminiError("Gemini returned an empty answer.", "upstream");

          send({ type: "stage_done", id: stage.id, text: carry, ms: Date.now() - stageStart });
        }
        send({ type: "done", text: carry, ms: Date.now() - startedAt });
      } catch (e) {
        send({ type: "error", stage: current, message: describeError(e, signal) });
      } finally {
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
        open = false;
      }
    },
    cancel() {
      stop.abort(); // the browser disconnected: stop spending Gemini quota
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
