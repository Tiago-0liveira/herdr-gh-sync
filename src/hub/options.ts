import type { Store } from "../store/store.ts";
import type { FieldName, ProjectFieldDef, RepoLabel } from "../shared/types.ts";
import { savedLabels } from "../sync/init.ts";
import type { FieldOptions } from "./api.ts";

const parse = <T>(s: string | null, d: T): T => (s ? (JSON.parse(s) as T) : d);

/** Board metadata saved by init and each pull (store meta keys: fieldDefs, assignable, labels, milestones, project, repo). */
export class StoreOptions implements FieldOptions {
  constructor(private store: Store) {}
  fieldDefs(): ProjectFieldDef[] { return parse(this.store.meta.get("fieldDefs"), []); }
  assignable(): string[] { return parse(this.store.meta.get("assignable"), []); }
  /** Label names (also those saved as bare names before v2). */
  labels(): string[] { return parse<unknown[]>(this.store.meta.get("labels"), []).map((l) => (typeof l === "string" ? l : (l as RepoLabel).name)).sort(); }
  labelInfo(): RepoLabel[] { return savedLabels(this.store.meta.get("labels")).sort((a, b) => a.name.localeCompare(b.name)); }
  milestones(): string[] { return parse(this.store.meta.get("milestones"), []); }
  repo(): string { return this.store.meta.get("repo") ?? ""; }
  project(): { title: string; number: number; url: string } { return parse(this.store.meta.get("project"), { title: "", number: 0, url: "" }); }
  /** Allowed values for a field, or null when any value goes. */
  options(field: FieldName): string[] | null {
    if (field === "labels") { const l = this.labels(); return l.length ? l : null; }
    if (field === "milestone") { const m = this.milestones(); return m.length ? m : null; }
    if (field === "assignees") { const a = this.assignable(); return a.length ? a : null; }
    const def = this.fieldDefs().find((d) => d.name === field);
    if (!def || (def.dataType !== "SINGLE_SELECT" && def.dataType !== "ITERATION")) return null;
    return def.options.map((o) => o.name);
  }
}
