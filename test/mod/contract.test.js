// The mod can't import src/, so the API is the contract: every route and event the
// pane uses must be one the hub defines, and the pane never starts a sync.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { EVENT_TYPES } from "../../src/shared/types.ts";
import { ROUTES } from "../../src/hub/api.ts";
import { repoFromRemote, DEFAULT_ARGV, DEFAULT_CLAIM_NAME, DEFAULT_REVIEW_PROMPT, DEFAULT_START_PROMPT } from "../../src/shared/agent-runs.ts";

// Each check is enforced from the task that creates its module (model.js: Task 5, api.js: Task 7).
const has = (f) => existsSync(new URL(`../../mod/lib/${f}`, import.meta.url).pathname);

test.skipIf(!has("api.js"))("every route the mod uses is a hub route, and none is POST /sync/run", async () => {
  const { ROUTES_USED } = await import("../../mod/lib/api.js");
  expect(ROUTES_USED.length).toBeGreaterThan(0);
  for (const r of ROUTES_USED) expect(ROUTES).toContain(r);
  expect(ROUTES_USED).not.toContain("POST /sync/run");
});

test("the pane's mirrored run defaults equal the shared ones", async () => {
  const R = await import("../../mod/lib/runs.js");
  expect(R.DEFAULT_START_PROMPT).toBe(DEFAULT_START_PROMPT);
  expect(R.DEFAULT_REVIEW_PROMPT).toBe(DEFAULT_REVIEW_PROMPT);
  expect(R.DEFAULT_CLAIM_NAME).toBe(DEFAULT_CLAIM_NAME);
  expect(R.DEFAULT_ARGV).toEqual(DEFAULT_ARGV);
  for (const u of ["https://github.com/o/sandbox.git", "git@github.com:O/Sandbox.git", "ssh://git@github.com/o/s", "/local/path", ""]) expect(R.repoFromRemote(u)).toBe(repoFromRemote(u));
});

test.skipIf(!has("model.js"))("every event the model handles is a hub event type", async () => {
  const { EVENTS_HANDLED } = await import("../../mod/lib/model.js");
  expect(EVENTS_HANDLED.length).toBeGreaterThan(0);
  for (const e of EVENTS_HANDLED) expect(EVENT_TYPES).toContain(e);
});
