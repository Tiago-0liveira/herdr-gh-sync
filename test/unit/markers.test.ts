import { test, expect } from "bun:test";
import { issueMarker, withIssueMarker, findIssueMarker, hubComment, findCommentMarker, stripMarkers, conflictComment, parseHubPrefix, stripHubPrefix } from "../../src/sync/markers.ts";

test("issueMarker", () => expect(issueMarker("L-3")).toBe("<!-- hub:L-3 -->"));
test("withIssueMarker appends two newlines and the marker", () => expect(withIssueMarker("body", "L-3")).toBe("body\n\n<!-- hub:L-3 -->"));
test("withIssueMarker on an empty body is just the marker", () => expect(withIssueMarker("", "L-3")).toBe("<!-- hub:L-3 -->"));
test("withIssueMarker is idempotent", () => expect(withIssueMarker(withIssueMarker("b", "L-1"), "L-1")).toBe("b\n\n<!-- hub:L-1 -->"));
test("findIssueMarker", () => expect(findIssueMarker("x\n\n<!-- hub:L-3 -->")).toBe("L-3"));
test("findIssueMarker with none → null", () => expect(findIssueMarker("plain")).toBeNull());
test("marker in a body typed by a person is found, but trust is the caller's job", () => expect(findIssueMarker("see <!-- hub:L-9 -->")).toBe("L-9"));
test("hubComment", () => expect(hubComment("tiago", "hello", 7)).toBe("**@tiago via hub:** hello\n\n<!-- hub:c7 -->"));
test("findCommentMarker", () => expect(findCommentMarker("**@tiago via hub:** hello\n\n<!-- hub:c7 -->")).toBe(7));
test("findCommentMarker with none → null", () => expect(findCommentMarker("hello")).toBeNull());
test("stripMarkers removes hub markers and the newlines before them", () => {
  expect(stripMarkers("b\n\n<!-- hub:L-1 -->")).toBe("b");
  expect(stripMarkers("**@tiago via hub:** hello\n\n<!-- hub:c7 -->")).toBe("**@tiago via hub:** hello");
  expect(stripMarkers("keep <!-- other -->")).toBe("keep <!-- other -->");
});
test("conflict comment lists every overwritten field once", () =>
  expect(conflictComment([{ field: "Status", gh: "Done" }, { field: "title", gh: "Old" }])).toBe("Overwritten by hub; GitHub had:\n- **Status:** Done\n- **title:** Old"));
test("conflict comment shows lists and empty values readably", () =>
  expect(conflictComment([{ field: "labels", gh: ["a", "b"] }, { field: "Worker", gh: null }])).toBe("Overwritten by hub; GitHub had:\n- **labels:** a, b\n- **Worker:** (empty)"));
test("conflict comment dedupes a field listed twice", () =>
  expect(conflictComment([{ field: "Status", gh: "Done" }, { field: "Status", gh: "Done" }])).toBe("Overwritten by hub; GitHub had:\n- **Status:** Done"));

test("hubComment credits a machine token's owner and names the agent", () =>
  expect(hubComment("Tiago-0liveira", "done", 9, "mbp/claude-1")).toBe("**@Tiago-0liveira via hub (mbp/claude-1):** done\n\n<!-- hub:c9 -->"));
test("parseHubPrefix reads both prefix forms", () => {
  expect(parseHubPrefix("**@tiago via hub:** hi")).toEqual({ login: "tiago", via: null });
  expect(parseHubPrefix("**@Tiago-0liveira via hub (mbp/claude-1):** hi")).toEqual({ login: "Tiago-0liveira", via: "mbp/claude-1" });
  expect(parseHubPrefix("hi **@x via hub:**")).toBeNull();
});
test("stripHubPrefix removes both prefix forms", () => {
  expect(stripHubPrefix("**@tiago via hub:** hi")).toBe("hi");
  expect(stripHubPrefix("**@Tiago-0liveira via hub (mbp):** hi")).toBe("hi");
});
