import { test, expect } from "bun:test";
import { Store } from "../../src/store/store.ts";
import { Auth } from "../../src/hub/auth.ts";

test("issue returns a token once and verify finds its name, role and owner", () => {
  const a = new Auth(new Store(":memory:"));
  const t = a.issue("tiago", "admin");
  expect(a.verify(t)).toEqual({ name: "tiago", role: "admin", owner: "tiago" });
  expect(a.verify(t + "x")).toBeNull();
});
test("a machine token carries the owner it was issued for", () => {
  const a = new Auth(new Store(":memory:"));
  expect(a.verify(a.issue("mbp", "write", "tiago"))).toEqual({ name: "mbp", role: "write", owner: "tiago" });
});
test("tokens are stored as SHA-256, never in plaintext", () => {
  const s = new Store(":memory:");
  const t = new Auth(s).issue("tiago", "read");
  const row = s.db.query("SELECT hash FROM users").get() as { hash: string };
  expect(row.hash).not.toContain(t);
  expect(row.hash).toBe(new Bun.CryptoHasher("sha256").update(t).digest("hex"));
});
test("revoke stops a token at once", () => {
  const a = new Auth(new Store(":memory:"));
  const t = a.issue("alex", "write");
  a.revoke("alex");
  expect(a.verify(t)).toBeNull();
});
test("issuing again for a name replaces the old token", () => {
  const a = new Auth(new Store(":memory:"));
  const t1 = a.issue("alex", "write"), t2 = a.issue("alex", "read");
  expect(a.verify(t1)).toBeNull();
  expect(a.verify(t2)!.role).toBe("read");
});
test("ensure creates the user with the given token, keeps it when unchanged, replaces a different hash", () => {
  const s = new Store(":memory:");
  const a = new Auth(s);
  expect(a.ensure("Tiago-0liveira", "hgs_one", "admin")).toBe(true);
  expect(a.verify("hgs_one")).toEqual({ name: "Tiago-0liveira", role: "admin", owner: "Tiago-0liveira" });
  expect(a.ensure("Tiago-0liveira", "hgs_one", "admin")).toBe(false);
  expect(a.ensure("Tiago-0liveira", "hgs_two", "admin")).toBe(true);
  expect(a.verify("hgs_one")).toBeNull();
  expect(a.verify("hgs_two")!.name).toBe("Tiago-0liveira");
});
test("ensure restores a revoked user with the new role", () => {
  const a = new Auth(new Store(":memory:"));
  const t = a.issue("alex", "read");
  a.revoke("alex");
  expect(a.ensure("alex", t, "admin")).toBe(true);
  expect(a.verify(t)).toEqual({ name: "alex", role: "admin", owner: "alex" });
});
test("ensure takes the token over from another name that holds it (no UNIQUE hash clash)", () => {
  const a = new Auth(new Store(":memory:"));
  const t = a.issue("tiago", "admin"); // e.g. config.json's token, issued under another name
  expect(a.ensure("Tiago-0liveira", t, "admin")).toBe(true);
  expect(a.verify(t)).toEqual({ name: "Tiago-0liveira", role: "admin", owner: "Tiago-0liveira" });
});
test("ensure with a token whose old row was revoked (hidden from verify) doesn't clash", () => {
  const a = new Auth(new Store(":memory:"));
  const t = a.issue("box", "write");
  a.revoke("box");
  expect(a.ensure("Tiago-0liveira", t, "admin")).toBe(true);
  expect(a.verify(t)!.name).toBe("Tiago-0liveira");
});
