import type { Link } from "../shared/types.ts";

export const linkKey = (l: Link) => `${l.kind}:${l.from}>${l.to}`;

/** result = (base ∩ hub ∩ gh) ∪ (hub − base) ∪ (gh − base) */
export function mergeLinks(base: Link[], hub: Link[], gh: Link[]): { result: Link[]; addToGh: Link[]; removeFromGh: Link[] } {
  const b = new Set(base.map(linkKey)), h = new Set(hub.map(linkKey)), g = new Set(gh.map(linkKey));
  const all = new Map<string, Link>();
  for (const l of [...base, ...hub, ...gh]) all.set(linkKey(l), l);
  const result: Link[] = [], addToGh: Link[] = [], removeFromGh: Link[] = [];
  for (const [k, l] of all) {
    const keep = (b.has(k) && h.has(k) && g.has(k)) || (h.has(k) && !b.has(k)) || (g.has(k) && !b.has(k));
    if (keep) result.push(l);
    if (keep && !g.has(k)) addToGh.push(l);
    if (!keep && g.has(k)) removeFromGh.push(l);
  }
  return { result, addToGh, removeFromGh };
}

/** relates_to has no direction: store it with from < to so both sides report the same link. */
export function canonLink(l: Link): Link {
  if (l.kind === "relates_to" && l.from > l.to) return { kind: l.kind, from: l.to, to: l.from };
  return { kind: l.kind, from: l.from, to: l.to };
}
