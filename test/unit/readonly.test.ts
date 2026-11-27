// The hub is read-only against GitHub: no mutation documents, no write methods, and a guard in gql.
import { test, expect } from "bun:test";
import { GraphQLGitHub } from "../../src/sync/graphql.ts";
import { ScopedGitHub } from "../../src/sync/scope.ts";
import { GitHubError } from "../../src/shared/errors.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";

const WRITE = /^(create|update|delete|add|remove|close|reopen|set)[A-Z]/;
/** FakeGitHub's test controls: they change the fake GitHub, never through the client seam. */
const FAKE_CONTROLS = ["setRemaining", "setOptions", "addIssues"];
const isFakeControl = (n: string) => n.endsWith("OnGitHub") || n.startsWith("fail") || n.startsWith("crash") || FAKE_CONTROLS.includes(n);

test("no mutation documents", async () => {
  const q = await import("../../src/sync/queries.ts");
  expect("M" in q).toBe(false);
  for (const doc of Object.values(q.Q)) expect(doc).not.toMatch(/^\s*mutation/);
});

test("no write methods", () => {
  const names = (proto: object) => Object.getOwnPropertyNames(proto).filter((n) => n !== "constructor");
  expect(names(GraphQLGitHub.prototype).filter((n) => WRITE.test(n))).toEqual([]);
  expect(names(ScopedGitHub.prototype).filter((n) => WRITE.test(n))).toEqual([]);
  expect(names(FakeGitHub.prototype).filter((n) => WRITE.test(n) && !isFakeControl(n))).toEqual([]);
});

test("GraphQLGitHub refuses a mutation", async () => {
  let calls = 0;
  const fetch = (async () => { calls++; return new Response("{}"); }) as unknown as typeof globalThis.fetch;
  const gh = new GraphQLGitHub({ token: "t", repo: "a/b", repoId: "R", projectId: "P", fetch });
  const err = await (gh as any).gql("mutation X { a }").catch((e: unknown) => e);
  expect(err).toBeInstanceOf(GitHubError);
  expect((err as Error).message).toContain("read-only");
  expect(calls).toBe(0);
});
