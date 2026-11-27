// Pure rules for the Needs you flag: how each event moves it and which local note it leaves.
import type { NeedsYou } from "../shared/types.ts";
import { StateError } from "../shared/errors.ts";

export const HUB_AUTHOR = "hub";
export const CLOSED_ANSWER = "issue closed";

export type FlagEvent =
  | { kind: "ask"; at: string; by: string; host: string | null; terminal: string | null; text: string }
  | { kind: "answer"; at: string; by: string; text: string }
  | { kind: "clear"; at: string; by: string; how: "done" | "resume" | "drag" }
  | { kind: "closed"; at: string };

export interface FlagStep {
  flag: NeedsYou | null; changed: boolean;
  note: { kind: "question" | "answer"; author: string; body: string; at: string } | null;
}

export function nextFlag(s: { flag: NeedsYou | null; closed: boolean }, ev: FlagEvent): FlagStep {
  switch (ev.kind) {
    case "ask":
      if (s.closed) throw new StateError("the issue is closed");
      return {
        flag: { at: s.flag?.at ?? ev.at, by: ev.by, host: ev.host, terminal: ev.terminal }, changed: true,
        note: { kind: "question", author: ev.by, body: ev.text, at: ev.at },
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
