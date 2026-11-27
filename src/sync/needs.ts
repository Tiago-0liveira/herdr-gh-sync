// Pure rules for the Needs you flag: how each event moves it and which local note it leaves.
import type { NeedsYou } from "../shared/types.ts";
import { StateError, ValidationError } from "../shared/errors.ts";

export const HUB_AUTHOR = "hub";
export const CLOSED_ANSWER = "issue closed";
export const MAX_OPTIONS = 6, MAX_OPTION_LEN = 200;

export type FlagEvent =
  | { kind: "ask"; at: string; by: string; host: string | null; terminal: string | null; text: string; options?: string[] | null }
  | { kind: "answer"; at: string; by: string; text: string }
  | { kind: "clear"; at: string; by: string; how: "done" | "resume" | "drag" }
  | { kind: "closed"; at: string };

export interface FlagStep {
  flag: NeedsYou | null; changed: boolean;
  /** options: a question's choices; absent when it has none. */
  note: { kind: "question" | "answer"; author: string; body: string; at: string; options?: string[] | null } | null;
}

/** A question's choices: trimmed, at most 6, each 1–200 characters, unique. None (undefined, null, []) is null. */
export function checkOptions(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) return null;
  const bad = (message: string) => new ValidationError(message, { field: "options" });
  if (!Array.isArray(raw) || raw.some((o) => typeof o !== "string")) throw bad("options must be a list of strings");
  if (raw.length === 0) return null;
  if (raw.length > MAX_OPTIONS) throw bad(`at most ${MAX_OPTIONS} options`);
  const out = (raw as string[]).map((o) => o.trim());
  if (out.some((o) => o === "")) throw bad("an option is empty");
  if (out.some((o) => o.length > MAX_OPTION_LEN)) throw bad(`an option is over ${MAX_OPTION_LEN} characters`);
  if (new Set(out).size !== out.length) throw bad("options must be unique");
  return out;
}

export function nextFlag(s: { flag: NeedsYou | null; closed: boolean }, ev: FlagEvent): FlagStep {
  switch (ev.kind) {
    case "ask":
      if (s.closed) throw new StateError("the issue is closed");
      return {
        flag: { at: s.flag?.at ?? ev.at, by: ev.by, host: ev.host, terminal: ev.terminal }, changed: true,
        note: { kind: "question", author: ev.by, body: ev.text, at: ev.at, ...(ev.options?.length ? { options: ev.options } : {}) },
      };
    case "answer":
      if (!s.flag) throw new StateError("nothing is waiting on an answer");
      return { flag: null, changed: true, note: { kind: "answer", author: ev.by, body: ev.text, at: ev.at } };
    case "clear":
      return { flag: null, changed: s.flag !== null, note: null };
    case "closed":
      if (!s.flag) return { flag: null, changed: false, note: null };
      return { flag: null, changed: true, note: { kind: "answer", author: HUB_AUTHOR, body: CLOSED_ANSWER, at: ev.at } };
  }
}
