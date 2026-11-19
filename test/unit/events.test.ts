import { test, expect } from "bun:test";
import { EventHub } from "../../src/hub/events.ts";

test("EventHub seq increases by one per publish and since(seq) returns only later events", () => {
  const e = new EventHub();
  const a = e.publish("cycle", { n: 1 }), b = e.publish("cycle", { n: 2 }), c = e.publish("cycle", { n: 3 });
  expect([a.seq, b.seq, c.seq]).toEqual([1, 2, 3]);
  expect(e.since(1)).toEqual([b, c]);
  expect(e.since(3)).toEqual([]);
});
test("since older than the buffer → snapshot.required", () => {
  const e = new EventHub(2);
  for (let i = 0; i < 5; i++) e.publish("cycle", i);
  expect((e.since(3) as any[]).map((x) => x.seq)).toEqual([4, 5]);
  expect(e.since(2)).toBe("snapshot.required");
});
test("a seq from the future (another hub life) → snapshot.required", () => {
  const e = new EventHub();
  e.publish("cycle", 1);
  expect(e.since(9)).toBe("snapshot.required");
});
test("restarted hub continues numbering from startSeq; an old seq it never buffered → snapshot.required", () => {
  const e = new EventHub(1000, 500);
  expect(e.since(500)).toEqual([]);
  expect(e.since(450)).toBe("snapshot.required");
  expect(e.publish("cycle", 1).seq).toBe(501);
});
test("subscribers get every published event", () => {
  const e = new EventHub();
  const got: number[] = [];
  e.subscribe((ev) => got.push(ev.seq));
  e.publish("cycle", 1); e.publish("cycle", 2);
  expect(got).toEqual([1, 2]);
});
