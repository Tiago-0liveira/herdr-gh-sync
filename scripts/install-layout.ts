// Puts the pane into the author's personal layout (pane-design.md §2): backs the file up, then writes the
// transformed layout, with panes framed by the hgs-pane header (mod-header/).
// Usage: bun scripts/install-layout.ts [layout-name] [--restore-header]   (default main-issues)
//   --restore-header   only puts Herdr's `pane` header back on the tab's panes
// Never pass a shipped layout (main, terminals, win98): Herdr replaces those at start.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { installPane, setHeaderMod, HEADER_MOD, LayoutShapeError } from "./layout-transform.ts";

const args = process.argv.slice(2);
const restore = args.includes("--restore-header");
const name = args.find((a) => !a.startsWith("--")) ?? "main-issues";
if (["main", "terminals", "win98"].includes(name)) { console.error(`install-layout: ${name} is a shipped layout; clone it first`); process.exit(1); }
const file = join(homedir(), ".config/herdr-app/layouts", `${name}.json`);
const before = JSON.parse(readFileSync(file, "utf8"));
let after;
try { after = restore ? setHeaderMod(before, "pane") : setHeaderMod(installPane(before), HEADER_MOD); }
catch (e) {
  if (e instanceof LayoutShapeError) { console.error(`install-layout: ${file}: ${e.message}`); process.exit(1); }
  throw e;
}
if (JSON.stringify(after) === JSON.stringify(before)) { console.log(`install-layout: ${file} already ${restore ? "has Herdr's pane header" : "has the pane and the hgs-pane header"}; nothing to do`); process.exit(0); }
const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
copyFileSync(file, backup);
writeFileSync(file, JSON.stringify(after, null, 2) + "\n");
console.log(`install-layout: wrote ${file} (backup ${backup})`);
