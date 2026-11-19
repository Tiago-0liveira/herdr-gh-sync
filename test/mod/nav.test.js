import { expect, test } from "bun:test";
import { createNav, createPicks } from "../../mod/lib/nav.js";
import { issueView } from "../../mod/lib/view.js";
import { hubIssue } from "./fixtures.js";

test("board → issue → issue → back → back returns to the board with its selection", () => {
  const nav = createNav();
  expect(nav.top()).toEqual({ kind: "board" });
  nav.board.selection = "12";
  nav.board.folds.add("Ready");
  nav.board.scroll = 340;
  nav.push({ kind: "issue", id: "12" });
  nav.push({ kind: "issue", id: "13" });
  expect(nav.top()).toEqual({ kind: "issue", id: "13" });
  expect(nav.depth).toBe(3);
  nav.back();
  expect(nav.top()).toEqual({ kind: "issue", id: "12" });
  nav.back();
  expect(nav.top()).toEqual({ kind: "board" });
  expect(nav.board.selection).toBe("12");
  expect(nav.board.folds.has("Ready")).toBe(true);
  expect(nav.board.scroll).toBe(340);
  nav.back();
  expect(nav.top()).toEqual({ kind: "board" }); // the board is the floor
});

test("pushing the issue already on top doesn't stack it twice", () => {
  const nav = createNav();
  nav.push({ kind: "issue", id: "12" });
  nav.push({ kind: "issue", id: "12" });
  expect(nav.depth).toBe(2);
});

test("Done starts folded", () => expect(createNav().board.folds.has("Done")).toBe(true));

test("a draft survives a breakpoint change", () => {
  const nav = createNav();
  nav.push({ kind: "issue", id: "12" });
  nav.setDraft("12", "title", "New tit");
  const i = hubIssue(12);
  issueView(i, { bp: "default", h: 900 });
  issueView(i, { bp: "board", h: 900 }); // the tree is rebuilt for the new breakpoint
  expect(nav.draft("12", "title")).toBe("New tit");
  expect(nav.draft("12", "body")).toBeUndefined();
  nav.clearDraft("12", "title");
  expect(nav.draft("12", "title")).toBeUndefined();
});

test("drafts survive leaving the issue and coming back", () => {
  const nav = createNav();
  nav.push({ kind: "issue", id: "12" });
  nav.setDraft("12", "comment", "half a thought");
  nav.back();
  nav.push({ kind: "issue", id: "12" });
  expect(nav.draft("12", "comment")).toBe("half a thought");
});

test("a pick result is applied once, only by the copy that asked", () => {
  const docked = createPicks("docked-1"), split = createPicks("split-2");
  const nonce = docked.request("status", "12", 4, "Status");
  const shared = { nonce, owner: "docked-1", value: "Ready" };
  expect(split.accept(shared)).toBeNull();
  expect(docked.accept(shared)).toEqual({ kind: "status", issue: "12", version: 4, field: "Status", value: "Ready" });
  expect(docked.accept(shared)).toBeNull(); // a re-render with the same shared value
  expect(docked.accept(null)).toBeNull();
  expect(docked.accept({ nonce: "other", owner: "docked-1", value: "x" })).toBeNull();
});

test("nonces are unique per request", () => {
  const p = createPicks("a");
  expect(p.request("status", "1", 1, "Status")).not.toBe(p.request("status", "1", 1, "Status"));
});
