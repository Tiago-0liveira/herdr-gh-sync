# Bug: field pickers don't apply (Status, Assignees, …)

Found 19 Nov 2026. **Fixed on 20 Nov.** Live check: Assignees and Status picks on #29 and #12 (09:07–09:08) reached the hub and were pushed to GitHub by the 09:11 cycle. It happens in the right panel and in the Issue board tab, and it survives a full Herdr restart.

## Root cause (20 Nov)
- **Not a redraw loop.** A copy learns of a pick only when it re-renders, so `takePicks()` runs inside `render()`. It did `cx.spawn(async (cx) => { await this.applyPick(pick, cx); … })`.
- **Herdr runs a spawn body at once, still in the caller's phase, until its first `await`.** The typings say so ("Calls `body(cx)` and adopts the promise"), and a probe confirmed it live.
- So `applyPick → applyPickAction → write()` reached `this.saving = true; cx.notify();` in the **render** phase. `cx.notify()` throws there ("cx.notify() is not allowed during the `render` phase"). `write()` rejected before `api.patch`, the hub got nothing, and `saving` was never reset, hence "Saving…" for good.
- **Comments worked** because `sendComment` runs from a click handler. **Filters worked** because the filter branch doesn't notify before its first `await`.
- No field PATCH from the pane had ever reached this hub: its `changes` table held only the 17:44 comment. So the pickers had probably never worked live, and the 17:35–17:45 commits weren't the cause.

**Evidence (a live probe mod opened with `mod.open`, 20 Nov):**

| Where | `cx.phase()` | `cx.notify()` |
| --- | --- | --- |
| spawn body started in render, before any `await` | `render` | throws |
| after `await null` | `task` | ok |
| after `await cx.sleep(0)` | `task` | ok |
| inside `cx.timer.after(0)` | `task` | ok |

**Fix:** `afterRender(cx, work)` in `mod/lib/nav.js` spawns `work` after `await cx.sleep(0)` and then redraws; `takePicks` uses it.
- `test/mod/nav.test.js` holds a fake `cx` with Herdr's phase rule. It pins the platform fact and checks that `afterRender` runs its work outside render.
- `test/mod/gpui-usage.test.js` checks that `takePicks` never uses a bare `cx.spawn`.

**Not explained by this:** the raised CPU and the debug logger going quiet on 19 Nov. Re-check both once the pickers work. The live reloads of the installed copy, which kill the old build's async contexts, may account for the logger.

The 19 Nov investigation follows, unchanged.

## Symptom
- Open an issue's Status or Assignees picker: the popup opens and lists the right options.
- Choosing one does nothing. The issue doesn't change, and the hub never receives a request.
- In the panel, the header shows "Saving…" and it never goes away.
- These still work: comments (posting one at 17:44 reached GitHub), filters, and opening issues.

## Evidence
**Pane log** (temporary logging in the installed copy, one file per JS runtime, attempt at 18:04 in the Issue board tab):
```
18:04:15.174 openPick      role=board owner=board-kf36vnyn field=Status issue=28 nonce=board-kf36vnyn:1:wf9285
18:04:15.175 popup.new     menu=field owner=board-kf36vnyn nonce=…:1:wf9285 overlay=o1 groups=1 multi=false
18:04:15.752 popup.choose  value="In progress"
18:04:15.752 popup.send    owner=board-kf36vnyn nonce=…:1:wf9285 value="In progress"
(nothing after this)
```
- After `popup.send`, no copy logs `takePicks.sees` for that nonce. Normally every copy logs it on its next render.
- Nothing is accepted and `write()` never runs.
- **Logging stops completely at that point**, even though the author kept trying other actions in the tab and the panel.

**Hub side** (temporary request log in `src/hub/server.ts`, since reverted): zero non-GET requests arrived during the attempts. Its `changes` table only holds the 17:44 comment.

**CPU:** Herdr sat at 9–16% CPU while nothing should have been happening (a sample taken at about 18:06). Idle is normally about 0–2%.

## Ruled out (each verified)

| Suspect | How it was ruled out |
| --- | --- |
| Hub PATCH broken | `curl -X PATCH --data-binary @file` with `{version, fields:{Status}}` returns 200 in milliseconds |
| Herdr `fetch` can't PATCH | A throwaway live mod (`mod.open`) did GET, POST and PATCH through Herdr's `fetch`: all three returned. PATCH got 200. |
| Async work spawned from `render()`'s `cx` never resumes | A live test mod: a `cx.spawn` started in `render()` completed its fetch |
| Wrong field names from the table | `ui/table.js` passes `"Status"` and `"assignees"`, and `pickPatch` maps them correctly |
| Pick plumbing (`createPicks` request/accept) | Correct and unit-tested. The owner and nonce match end to end (log above). |
| Popup copy takes the wrong role | Fixed earlier in `60dcdda` (`copyRole` reads `props()`). The log shows `popup.new` with `menu=field`. |
| `myWrites` undefined | It's set for the main, board and split roles in `init` |
| Stale state from live reloads | Still fails after quitting and reopening Herdr |

## Leading hypothesis: a redraw loop driven by `setShared` during render
- Herdr re-renders every copy whenever any copy calls `setShared`.
- Code added between 17:35 and 17:43 writes shared state while drawing:
  - `herdr-gh-sync.boardHeads` and the Board tab registry `herdr-gh-sync.boards` (`6fceb20` "the board copy learns its tab on every render …", `07abbba`);
  - the Issues button calling `layout.resize` when its measured width changes (`9d69180`).
- If any of those writes a value that compares as new on every render, every copy redraws forever. That would explain all of it:
  - async work such as the PATCH `fetch` and the logger's writes starves;
  - "Saving…" never clears;
  - the CPU stays raised;
  - nothing logs after the pick, because a pick's `setShared` kicks the loop.

The author first reported the pickers around 17:44, right after those commits were installed. Comments and filters may have worked only because they were tried earlier, or because their result is applied before the loop starts.

## Next steps
1. **Confirm the loop.** Count renders per second in one copy with the CAS-correct logger below, or watch Herdr's CPU with the Issue board tab closed versus open. The tab owns `boardHeads` and the registry.
2. **Bisect if needed.** `git stash` / check out `29160af`, the last commit before the header work. Run `scripts/link-mod.sh` and try a picker, then step forward through `07abbba`, `6fceb20`, `1fc195f`, `9d69180`.
3. **Fix test-first.**
   - Never `setShared` or call `layout.resize` from `render()` unless the value really changed. Compare with a stable deep-equal; no timestamps or fresh objects.
   - Better still, move those writes out of render into an `init` task or the event that causes them.
   - Add a guard test: a static scan for `setShared(`/`run("layout.resize"` reachable from render paths, or a lib-level "write only on change" helper with tests.
4. Re-test both pickers in the panel and the Board tab, and check the CPU is back near idle.

## Debugging recipes (they cost hours today)
- **`writeTextFile` is compare-and-swap:** `writeTextFile(path, text, expected)` writes only if the file still equals `expected` (`null` creates a new file). Without it, only the first write of a log lands. A working logger:
  ```js
  import { writeTextFile, home } from "herdr";
  const rid = Math.random().toString(36).slice(2, 7);
  const path = () => `${home()}/.config/herdr-app/data/hgs-debug-${rid}.jsonl`;
  let buf = "", written = null, chain = Promise.resolve();
  export function dbg(o) {
    buf += JSON.stringify({ t: new Date().toISOString().slice(11, 23), rid, ...o }) + "\n";
    chain = chain.then(async () => { const snap = buf; if (snap === written) return;
      try { await writeTextFile(path(), snap, written); written = snap; } catch {} });
  }
  ```
  - Put it only in the **installed** copy (`~/.config/herdr-app/mods/herdr-gh-sync/`). `scripts/link-mod.sh` removes it again.
- **Live reloads:** editing the installed copy live-reloads it, and after a live reload the copies stop handling `herdr-app do herdr-gh-sync.<cmd>` commands; the command loop seems to die. Quit and reopen Herdr, or switch layouts for the panel copy, before relying on commands.
- **Commands reach only copies that are shown.**
- **Hub request log:** in `src/hub/server.ts`'s `fetch(req, srv)`, wrap `handle(req)` to `console.log` the method, path, status and body for non-GET requests. Then restart the hub (see `docs/HANDOFF.md`) and `hc read <hub terminal>`.
- **A live throwaway mod:**
  1. Put a folder in `~/.config/herdr-app/mods/<name>` with `{"place":"none"}` (no docking).
  2. `herdr-app do mod.open '{"name":"<name>"}'` to open it; run the same command again to close it.
  3. Delete the folder.
  4. Log with `exec("/bin/sh", ["-c", 'printf "%s\n" "$1" >> "$2"', "sh", line, file])`.
