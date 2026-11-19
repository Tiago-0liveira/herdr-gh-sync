import { test, expect } from "bun:test";
import { mergeLinks, linkKey } from "../../src/sync/links.ts";
import type { Link, LinkKind } from "../../src/shared/types.ts";

const L = (from: string, to: string, kind: LinkKind = "blocked_by"): Link => ({ kind, from, to });
const set = (ls: Link[]) => ls.map(linkKey).sort();

test("added on both sides → union", () => expect(set(mergeLinks([], [L("a", "b")], [L("a", "c")]).result)).toEqual(set([L("a", "b"), L("a", "c")])));
test("removed in hub → removed from GitHub", () => expect(mergeLinks([L("a", "b")], [], [L("a", "b")]).removeFromGh).toEqual([L("a", "b")]));
test("removed on GitHub → stays removed", () => expect(mergeLinks([L("a", "b")], [L("a", "b")], []).result).toEqual([]));
test("hub add is pushed", () => expect(mergeLinks([], [L("a", "b")], []).addToGh).toEqual([L("a", "b")]));
test("same pair with different kinds are different links", () => expect(mergeLinks([], [L("a", "b", "relates_to")], [L("a", "b")]).result.length).toBe(2));
test("unchanged links on both sides stay and nothing is sent", () => {
  const m = mergeLinks([L("a", "b")], [L("a", "b")], [L("a", "b")]);
  expect(m.result).toEqual([L("a", "b")]); expect(m.addToGh).toEqual([]); expect(m.removeFromGh).toEqual([]);
});
test("removed in hub and on GitHub → gone, nothing sent", () => {
  const m = mergeLinks([L("a", "b")], [], []);
  expect(m.result).toEqual([]); expect(m.removeFromGh).toEqual([]);
});
