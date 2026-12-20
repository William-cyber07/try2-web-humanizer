"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { STAGES, type StageDef } from "@/lib/pipeline";
import { activeStage, type RunState, type StageState, type StageStatus } from "@/lib/runState";
import { countWords, formatDuration } from "@/lib/text";
import { CheckIcon, CopyIcon } from "./icons";
import { Seal } from "./Seal";

type CopyFn = (text: string, message: string) => void;

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function statusLabel(state: StageState): string {
  switch (state.status) {
    case "idle":
      return "Waiting";
    case "active":
      return "Working";
    case "done":
      return state.ms !== undefined ? formatDuration(state.ms) : "Done";
    case "error":
      return "Didn't finish";
  }
}

/** The numbered dot on the rail. It becomes a check when its step is done. */
function Dot({ status, number }: { status: StageStatus; number: number }) {
  return (
    <span className="dot" aria-hidden="true">
      {status === "done" ? <CheckIcon /> : status === "error" ? "!" : number}
    </span>
  );
}

/** Grey bars that stand in for text while a step is working. */
function Skeleton() {
  return (
    <div className="skeleton" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

/** Shows the first few lines of a step's text, with a button to show the rest. */
function ClampedText({ text, lang }: { text: string; lang: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <>
      <p ref={ref} lang={lang} className={expanded ? "stage-text" : "stage-text clamped"}>
        {text}
      </p>
      {(overflows || expanded) && (
        <button type="button" className="btn-text show-all" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

interface StationProps {
  stage: StageDef;
  number: number;
  state: StageState;
  onCopy: CopyFn;
}

/** One translation stop: German, Chinese, Hindi, or English again. */
function Station({ stage, number, state, onCopy }: StationProps) {
  const text = state.status === "done" ? state.text : undefined;
  return (
    <li
      id={`station-${stage.id}`}
      className="station"
      data-tone={stage.id}
      data-status={state.status}
      aria-current={state.status === "active" ? "step" : undefined}
    >
      <Dot status={state.status} number={number} />
      <div className="station-card">
        <div className="station-head">
          <div className="station-title">
            <h3 className="station-name" lang={stage.lang}>
              {stage.native}
            </h3>
            <span className="station-route">{stage.route}</span>
          </div>
          <span className="station-meta">
            {statusLabel(state)}
            {text && (
              <button
                type="button"
                className="icon-btn"
                aria-label={`Copy the ${stage.name} text`}
                onClick={() => onCopy(text, `${stage.name} text copied`)}
              >
                <CopyIcon />
              </button>
            )}
          </span>
        </div>
        {state.status === "active" && <Skeleton />}
        {text && <ClampedText text={text} lang={stage.lang} />}
        {state.status === "error" && <p className="station-note">This step didn&apos;t finish.</p>}
      </div>
    </li>
  );
}

/** The last stop: the humanized text, with the seal stamped on it. */
function FinalStation({ stage, number, state, totalMs, onCopy }: StationProps & { totalMs?: number }) {
  const text = state.status === "done" ? state.text : undefined;
  return (
    <li
      id="station-human"
      className="station station-final"
      data-tone="human"
      data-status={state.status}
      aria-current={state.status === "active" ? "step" : undefined}
    >
      <Dot status={state.status} number={number} />
      <div className="sheet final-sheet">
        <div className="station-head">
          <div className="station-title">
            <h3 className="station-name">{stage.native}</h3>
            <span className="station-route">{stage.route}</span>
          </div>
          {!text && <span className="station-meta">{statusLabel(state)}</span>}
        </div>

        {state.status === "idle" && <p className="final-empty">Your finished text lands here.</p>}
        {state.status === "active" && <Skeleton />}
        {state.status === "error" && <p className="station-note">This step didn&apos;t finish.</p>}

        {text && (
          <>
            <p className="final-text" lang={stage.lang}>
              {text}
            </p>
            <div className="final-foot">
              <button type="button" className="btn btn-primary" onClick={() => onCopy(text, "Humanized text copied")}>
                <CopyIcon /> Copy text
              </button>
              <span className="final-meta">
                {countWords(text)} words{totalMs !== undefined ? `, finished in ${formatDuration(totalMs)}` : ""}
              </span>
            </div>
            <Seal />
          </>
        )}
      </div>
    </li>
  );
}

export function Relay({ run, onCopy }: { run: RunState; onCopy: CopyFn }) {
  const active = activeStage(run);

  // Keep the working step in view. This matters most on a phone, where the relay sits below the input.
  useEffect(() => {
    if (!active) return;
    document
      .getElementById(`station-${active}`)
      ?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [active]);

  useEffect(() => {
    if (run.phase !== "done") return;
    document
      .getElementById("station-human")
      ?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [run.phase]);

  return (
    <section className="relay" aria-labelledby="relay-title">
      <h2 id="relay-title" className="sr-only">
        The relay, step by step
      </h2>
      <ol className="stations">
        {STAGES.map((stage, i) =>
          stage.kind === "humanize" ? (
            <FinalStation
              key={stage.id}
              stage={stage}
              number={i + 1}
              state={run.stages[stage.id]}
              totalMs={run.totalMs}
              onCopy={onCopy}
            />
          ) : (
            <Station key={stage.id} stage={stage} number={i + 1} state={run.stages[stage.id]} onCopy={onCopy} />
          ),
        )}
      </ol>
    </section>
  );
}
