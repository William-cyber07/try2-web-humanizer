// Shared by the server (which runs the relay) and the browser (which draws it).
// Nothing secret belongs in this file.

/** Longest text the app accepts, in characters. */
export const MAX_INPUT_CHARS = 6000;

export type StageId = "de" | "zh" | "hi" | "en" | "human";

export interface StageDef {
  id: StageId;
  kind: "translate" | "humanize";
  /** Name shown in the UI, written in its own language. */
  native: string;
  /** Plain English name. */
  name: string;
  /** Language tag of the text this stage produces (used for the lang attribute). */
  lang: string;
  /** One-line description of what the stage does. */
  route: string;
  /** Translation stages only: language names used in the prompt. */
  from?: string;
  to?: string;
}

/** The fixed relay: English to German to Chinese to Hindi to English, then the rewrite. */
export const STAGES: readonly StageDef[] = [
  { id: "de", kind: "translate", native: "Deutsch", name: "German", lang: "de", route: "English to German", from: "English", to: "German" },
  { id: "zh", kind: "translate", native: "中文", name: "Chinese", lang: "zh-Hans", route: "German to Chinese", from: "German", to: "Simplified Chinese" },
  { id: "hi", kind: "translate", native: "हिन्दी", name: "Hindi", lang: "hi", route: "Chinese to Hindi", from: "Simplified Chinese", to: "Hindi (Devanagari script)" },
  { id: "en", kind: "translate", native: "English", name: "English", lang: "en", route: "Hindi back to English", from: "Hindi", to: "English" },
  { id: "human", kind: "humanize", native: "Humanized", name: "Final rewrite", lang: "en", route: "Rewritten in a natural voice" },
];

/** One line of the streaming response from POST /api/humanize (newline-delimited JSON). */
export type StreamEvent =
  | { type: "ready"; remaining: number; limit: number }
  | { type: "stage_start"; id: StageId }
  | { type: "stage_done"; id: StageId; text: string; ms: number }
  | { type: "done"; text: string; ms: number }
  | { type: "error"; stage?: StageId; message: string }
  | { type: "ping" };
