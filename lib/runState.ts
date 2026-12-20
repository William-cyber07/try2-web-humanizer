// The state of one run, as the screen sees it. The server sends events (lib/pipeline.ts)
// and this reducer folds them into something easy to draw.

import { STAGES, type StageId, type StreamEvent } from "./pipeline";

export type StageStatus = "idle" | "active" | "done" | "error";
export type Phase = "idle" | "running" | "done" | "error" | "stopped";

export interface StageState {
  status: StageStatus;
  text?: string;
  ms?: number;
}

export interface RunState {
  phase: Phase;
  stages: Record<StageId, StageState>;
  error?: { message: string; stage?: StageId };
  totalMs?: number;
  usage?: { remaining: number; limit: number };
}

export type RunAction =
  | { type: "start" }
  | { type: "reset" }
  | { type: "event"; event: StreamEvent }
  | { type: "fail"; message: string }
  | { type: "stopped" }
  | { type: "ended" }; // the stream closed

function blankStages(): Record<StageId, StageState> {
  const stages = {} as Record<StageId, StageState>;
  for (const s of STAGES) stages[s.id] = { status: "idle" };
  return stages;
}

export function initialRunState(): RunState {
  return { phase: "idle", stages: blankStages() };
}

export function activeStage(state: RunState): StageId | undefined {
  return STAGES.find((s) => state.stages[s.id].status === "active")?.id;
}

/** Marks one stage as failed (or the active one, if none is named). */
function withError(state: RunState, message: string, stage?: StageId): RunState {
  const target = stage ?? activeStage(state);
  const stages = { ...state.stages };
  if (target) stages[target] = { ...stages[target], status: "error" };
  return { ...state, phase: "error", stages, error: { message, stage: target } };
}

export function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case "reset":
      return initialRunState();

    case "start":
      // Keep the usage counter from the last run; everything else starts fresh.
      return { ...initialRunState(), phase: "running", usage: state.usage };

    case "fail":
      return withError(state, action.message);

    case "stopped": {
      const stages = { ...state.stages };
      for (const s of STAGES) if (stages[s.id].status === "active") stages[s.id] = { status: "idle" };
      return { ...state, phase: "stopped", stages };
    }

    case "ended":
      return state.phase === "running"
        ? withError(state, "The connection closed before the text came back. Try again.")
        : state;

    case "event": {
      const ev = action.event;
      switch (ev.type) {
        case "ready":
          return { ...state, usage: { remaining: ev.remaining, limit: ev.limit } };
        case "stage_start":
          return { ...state, stages: { ...state.stages, [ev.id]: { status: "active" } } };
        case "stage_done":
          return { ...state, stages: { ...state.stages, [ev.id]: { status: "done", text: ev.text, ms: ev.ms } } };
        case "done":
          return {
            ...state,
            phase: "done",
            totalMs: ev.ms,
            stages: { ...state.stages, human: { ...state.stages.human, status: "done", text: ev.text } },
          };
        case "error":
          return withError(state, ev.message, ev.stage);
        case "ping":
          return state;
      }
    }
  }
}
