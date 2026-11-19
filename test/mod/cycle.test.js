import { expect, test } from "bun:test";
import { createModel } from "../../mod/lib/model.js";
import { cycleStrip } from "../../mod/lib/format.js";
import { META } from "./fixtures.js";

const at = (hm) => Date.parse(`2026-11-19T${hm}:00`); // local time, as clock() prints it
const iso = (hm) => new Date(at(hm)).toISOString();
const status = (last, next) => ({ lastCycle: { startedAt: iso(last), finishedAt: iso(last), durationMs: 900, points: 2, pulled: 0, pushed: 0 }, nextCycleAt: next ? iso(next) : null, running: false, queueLength: 0, errors: [], cycleIntervalS: 300, recent: [], budget: null, paused: null });

test("a cycle event moves the model's nextCycleAt on, and the strip shows the next time, not the last", () => {
  const m = createModel({});
  m.applySnapshot([], META);
  m.sync = status("15:15", "15:20");
  m.applyEvent({ seq: 1, type: "cycle", data: status("15:20", "15:25") });
  expect(m.sync.nextCycleAt).toBe(iso("15:25"));
  const text = cycleStrip(m.sync, "wide", at("15:20") + 30_000);
  expect(text).toContain("Last cycle 15:20");
  expect(text).toContain("next 15:25");
});

test("a status whose next time isn't after the last cycle (an older hub) shows finish + interval", () => {
  const text = cycleStrip(status("15:20", "15:20"), "wide", at("15:20") + 30_000);
  expect(text).toContain("next 15:25 (in 5m)");
  expect(cycleStrip(status("15:20", "15:20"), "narrow", at("15:20") + 30_000)).toBe("next 5m");
});
