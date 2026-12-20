"use client";

import type { User } from "firebase/auth";
import { useEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { readNdjson } from "@/lib/ndjson";
import { MAX_INPUT_CHARS, STAGES, type StreamEvent } from "@/lib/pipeline";
import { activeStage, initialRunState, runReducer, type RunState } from "@/lib/runState";
import { SAMPLE_TEXT } from "@/lib/sample";
import { countWords, formatDuration } from "@/lib/text";
import { signOut } from "./AuthProvider";
import { StopIcon } from "./icons";
import { Relay } from "./Relay";
import { Mark } from "./Seal";

const fmt = (n: number) => n.toLocaleString("en-US");

/** Sends the text to our own server. The server checks the login before doing anything else. */
async function post(user: User, text: string, signal: AbortSignal, forceRefresh: boolean): Promise<Response> {
  const token = await user.getIdToken(forceRefresh);
  return fetch("/api/humanize", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text }),
    signal,
  });
}

/** The server explains its refusals in JSON. If we can't read that, fall back to a plain sentence. */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    /* the body wasn't JSON */
  }
  if (res.status === 401) return "Your login expired. Sign out and sign in again.";
  if (res.status === 413) return "That text is too large.";
  if (res.status >= 500) return "The server had a problem. Try again in a moment.";
  return "Something went wrong. Try again.";
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some browsers and embedded views block the clipboard API, so fall back to the older way.
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.appendChild(box);
    box.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    box.remove();
    return ok;
  }
}

function statusText(run: RunState): string {
  switch (run.phase) {
    case "running": {
      const active = activeStage(run);
      const i = active ? STAGES.findIndex((s) => s.id === active) : -1;
      return i >= 0 ? `Step ${i + 1} of ${STAGES.length}: ${STAGES[i].route}` : "Starting";
    }
    case "done":
      return `Done in ${formatDuration(run.totalMs ?? 0)}.`;
    case "stopped":
      return "Stopped. The steps that finished are kept.";
    default:
      return "";
  }
}

export function Studio({ user }: { user: User }) {
  const [text, setText] = useState("");
  const [run, dispatch] = useReducer(runReducer, undefined, initialRunState);
  const [toast, setToast] = useState({ text: "", visible: false });

  const abortRef = useRef<AbortController | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const sourceRef = useRef<HTMLTextAreaElement>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const chars = text.trim().length;
  const over = chars > MAX_INPUT_CHARS;
  const running = run.phase === "running";
  const canRun = chars > 0 && !over;

  async function start() {
    const input = text.trim();
    if (!input || input.length > MAX_INPUT_CHARS || running) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    dispatch({ type: "start" });

    try {
      let res = await post(user, input, controller.signal, false);
      // A token lasts an hour. If the server says it has expired, fetch a fresh one and try once more.
      if (res.status === 401) res = await post(user, input, controller.signal, true);

      if (!res.ok || !res.body) {
        if (abortRef.current === controller) dispatch({ type: "fail", message: await errorMessage(res) });
        return;
      }

      for await (const event of readNdjson<StreamEvent>(res.body)) {
        if (abortRef.current !== controller) return; // stopped, or a newer run took over
        dispatch({ type: "event", event });
      }
      if (abortRef.current === controller) dispatch({ type: "ended" });
    } catch {
      if (controller.signal.aborted || abortRef.current !== controller) return;
      dispatch({ type: "fail", message: "Couldn't reach the server. Check your connection and try again." });
    }
  }

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: "stopped" });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void start();
    }
  }

  function clearAll() {
    setText("");
    dispatch({ type: "reset" });
    sourceRef.current?.focus();
  }

  async function copy(value: string, message: string) {
    const ok = await copyToClipboard(value);
    window.clearTimeout(toastTimer.current);
    setToast({ text: ok ? message : "Couldn't copy. Select the text and copy it yourself.", visible: true });
    toastTimer.current = window.setTimeout(() => setToast((t) => ({ ...t, visible: false })), 2400);
  }

  const failed = run.phase === "error";
  const usage = run.usage && !running ? `${run.usage.remaining} of ${run.usage.limit} runs left today.` : "";
  const status = [failed ? "" : statusText(run), usage].filter(Boolean).join(" ");

  return (
    <div className="app">
      <header className="topbar">
        <div className="wordmark">
          <Mark />
          HumanizeAI
        </div>
        <div className="who">
          <span className="who-name">{user.displayName || user.email}</span>
          <button type="button" className="btn-text" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <main className="main">
        <div className="intro">
          <h1>Make it sound like a person wrote it</h1>
          <p>
            Your text goes from English to German, Chinese and Hindi, then back to English and gets a final rewrite.
            You see each step as it finishes.
          </p>
        </div>

        <div className="studio">
          <section className="sheet input-sheet">
            <label className="input-label" htmlFor="source">
              Your text
            </label>
            <textarea
              id="source"
              ref={sourceRef}
              className="source"
              value={text}
              placeholder="Paste or type your text here."
              spellCheck
              aria-invalid={over}
              aria-describedby="source-meta"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <div id="source-meta" className="input-meta">
              <span>{fmt(countWords(text))} words</span>
              <span className={over ? "over" : undefined}>
                {over
                  ? `${fmt(chars - MAX_INPUT_CHARS)} characters over the limit`
                  : `${fmt(chars)} / ${fmt(MAX_INPUT_CHARS)}`}
              </span>
            </div>

            <div className="actions">
              <button
                type="button"
                className={running ? "btn btn-stop" : "btn btn-primary"}
                onClick={running ? stop : () => void start()}
                disabled={!running && !canRun}
                title={running ? "Stop" : "Humanize (Ctrl+Enter)"}
              >
                {running ? (
                  <>
                    <StopIcon /> Stop
                  </>
                ) : (
                  "Humanize"
                )}
              </button>
              <button type="button" className="btn-text" onClick={() => setText(SAMPLE_TEXT)} disabled={running}>
                Try an example
              </button>
              <button type="button" className="btn-text" onClick={clearAll} disabled={running || (!text && run.phase === "idle")}>
                Clear
              </button>
            </div>

            {failed && run.error && (
              <p className="msg msg-error" role="alert">
                {run.error.message}
              </p>
            )}
            <p className={status ? "status" : "status hint"} role="status">
              {status || (failed ? "" : "Short texts take about half a minute. Long ones can take a few minutes.")}
            </p>
          </section>

          <Relay run={run} onCopy={(value, message) => void copy(value, message)} />
        </div>
      </main>

      <div className="toast" role="status" aria-live="polite" data-show={toast.visible ? "true" : "false"}>
        {toast.text}
      </div>
    </div>
  );
}
