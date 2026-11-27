import type { Store } from "../store/store.ts";
import type { ProjectFieldDef, RepoLabel } from "../shared/types.ts";
import { savedLabels } from "../sync/init.ts";
import type { FieldOptions } from "./api.ts";

const parse = <T>(s: string | null, d: T): T => (s ? (JSON.parse(s) as T) : d);

/** Board metadata saved by init and the cycle (store meta keys: fieldDefs, assignable, labels, project, repo). */
export class StoreOptions implements FieldOptions {
  constructor(private store: Store) {}
  fieldDefs(): ProjectFieldDef[] { return parse(this.store.meta.get("fieldDefs"), []); }
  assignable(): string[] { return parse(this.store.meta.get("assignable"), []); }
  /** Label names (also those saved as bare names before v2). */
  labels(): string[] { return parse<unknown[]>(this.store.meta.get("labels"), []).map((l) => (typeof l === "string" ? l : (l as RepoLabel).name)).sort(); }
  labelInfo(): RepoLabel[] { return savedLabels(this.store.meta.get("labels")).sort((a, b) => a.name.localeCompare(b.name)); }
  repo(): string { return this.store.meta.get("repo") ?? ""; }
  project(): { title: string; number: number; url: string } { return parse(this.store.meta.get("project"), { title: "", number: 0, url: "" }); }
}
