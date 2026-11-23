// Popup and small-dialog copies of this mod (props.menu): pickers, the filter popup, the row and comment
// menus, the cycle and My agents popups. They never call the hub: a choice goes back to the copy that
// asked through setShared("herdr-gh-sync.pick", { nonce, owner, seq, value }).
import { Input } from "gpui-base";
import { div, h_flex, v_flex, icon, kicker, statusDot, avatar, agentIcon, iconButton, tag } from "./kit.js";

/**
 * p (props): { menu, title?, groups: [{ key?, label?, options: [{ value, text, dot?, icon?, avatar?, hint?, on?, danger? }] }],
 *   multi?, search?, footnote?, lines? (read-only text) }
 * st: { at, query, input, chosen: Map<groupKey, Set> }
 */
export function popup(s, p, st, o) {
  const q = (st.query ?? "").toLowerCase();
  const groups = (p.groups ?? []).map((g) => ({ ...g, options: g.options.filter((x) => !q || x.text.toLowerCase().includes(q)) }));
  const flat = groups.flatMap((g) => g.options.map((x) => ({ g, x })));
  let i = -1;
  const optionRow = (g, x) => {
    i++;
    const n = i, on = st.chosen?.get(g.key ?? "")?.has(x.value) ?? x.on;
    return h_flex().id(`pop-${g.key ?? ""}-${x.value}`).h(31).px(8).gap(9).flex_none().items_center().rounded(s.rad(7)).cursor_pointer()
      .text_color(x.danger ? s.r.errorText : s.r.text)
      .when(n === st.at, (el) => el.bg(s.win98 ? s.r.selectedBg : s.r.rowHover).when(s.win98, (y) => y.text_color(s.r.selectedFg)))
      .hover((el) => el.bg(s.r.rowHover))
      .on_click((_e, cx) => o.choose(g, x, cx))
      .when(Boolean(x.dot), (el) => el.child(statusDot(s, x.dot)))
      .when(Boolean(x.icon), (el) => el.child(icon(s, x.icon, 14)))
      .when(x.avatar !== undefined, (el) => el.child(avatar(s, x.avatar)))
      .when(Boolean(p.multi), (el) => el.child(div().size(14).flex_none().rounded(s.rad(4)).border_1().border_color(on ? s.t.accent : s.r.inputBorder).when(on, (y) => y.bg(s.t.accent)).flex().items_center().justify_center()
        .when(on, (y) => y.child(icon(s, "check", 11, s.t.accent_foreground)))))
      .child(div().flex_1().min_w(0).truncate().child(x.text))
      .when(Boolean(x.hint), (el) => el.child(div().text_size(s.ts(11)).text_color(s.r.sec).child(x.hint)))
      .when(!p.multi && on, (el) => el.child(icon(s, "check", 14, s.r.text)));
  };
  return v_flex().id("popup").track_focus(o.handle).on_key_down((e, cx) => o.key(e, flat, cx)).w_full().p(5).bg(s.r.popoverBg).text_size(s.ts(12.8))
    .when(Boolean(p.search), (el) => el.child(div().mx(3).mb(4).h(28).px(8).flex().items_center().rounded(s.rad(7)).border_1().border_color(s.t.accent).child(Input.new(st.input).h_full().text_size(s.ts(12.8)))))
    .when(Boolean(p.title), (el) => el.child(div().px(8).pt(4).pb(6).text_size(s.ts(11)).text_color(s.r.sec).child(p.title)))
    .children((p.lines ?? []).map((l, n) => h_flex().id(`pl-${n}`).min_h(24).px(8).gap(9).items_center().text_size(s.ts(12))
      .child(div().w(96).flex_none().text_color(s.r.textMuted).child(l[0])).child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(l[1]))))
    .children(groups.flatMap((g, gi) => [
      ...(gi > 0 && g.label ? [div().h(1).my(4).bg(s.r.divider)] : []),
      ...(g.label && groups.length > 1 ? [div().px(8).pt(4).pb(6).child(kicker(s, g.label))] : []),
      ...g.options.map((x) => optionRow(g, x)),
      ...(g.options.length === 0 ? [div().px(8).h(28).flex().items_center().text_color(s.r.sec).child("No matches")] : []),
    ]))
    .when(Boolean(p.footnote), (el) => el.child(div().px(8).pt(6).pb(2).text_size(s.ts(11)).text_color(s.r.sec).whitespace_normal().child(p.footnote)));
}

import { InputState } from "gpui-base";
import { props, setShared, closeOverlay } from "herdr";
import { filterMenu, setFilter } from "../lib/view.js";
import { filterMenuView } from "./filters.js";
import { formatSort, parseSort, sortChoice, sortMenu } from "../lib/sort.js";
import { sortMenuView } from "./sort.js";

export const PICK_KEY = "herdr-gh-sync.pick";

/** The state and handlers of a popup copy; main.js delegates its init/render to this. */
export class PopupCopy {
  constructor(cx, handle, p = props() ?? {}) {
    this.p = p;
    this.handle = handle;
    this.seq = 0;
    this.st = { at: 0, query: "", chosen: new Map() };
    for (const g of p.groups ?? []) this.st.chosen.set(g.key ?? "", new Set(g.options.filter((x) => x.on).map((x) => x.value)));
    if (p.search) {
      this.st.input = InputState.new({ placeholder: p.searchPlaceholder ?? "Search" });
      this.st.input.on("change", (_e, cx) => { this.st.query = this.st.input.value(); this.st.at = 0; cx.notify(); });
      this.st.input.focus();
    } else handle.focus();
  }

  send(value) { setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: ++this.seq, value }); }

  choose(g, x, cx) {
    if (this.p.multi) {
      const set = this.st.chosen.get(g.key ?? "") ?? new Set();
      const was = set.has(x.value);
      if (this.p.groupsAreFilters) set.clear(); // a filter holds one value per group
      if (was) set.delete(x.value); else set.add(x.value);
      this.st.chosen.set(g.key ?? "", set);
      this.send(this.p.groupsAreFilters ? { key: g.key, value: x.value } : [...set]);
      cx.notify();
      return;
    }
    this.send(g.key ? { key: g.key, value: x.value } : x.value);
    closeOverlay(this.p.overlay);
  }

  key(e, flat, cx) {
    const k = e.keystroke ?? e.key;
    if (k === "down") this.st.at = Math.min(flat.length - 1, this.st.at + 1);
    else if (k === "up") this.st.at = Math.max(0, this.st.at - 1);
    else if (k === "enter" && flat[this.st.at]) { if (this.p.multi) { closeOverlay(this.p.overlay); return; } this.choose(flat[this.st.at].g, flat[this.st.at].x, cx); return; }
    else if (k === "space" && this.p.multi && flat[this.st.at]) this.choose(flat[this.st.at].g, flat[this.st.at].x, cx);
    else if (/^[1-9]$/.test(k) && this.p.digits && flat[Number(k) - 1]) { this.choose(flat[Number(k) - 1].g, flat[Number(k) - 1].x, cx); return; }
    else if (k === "escape") { closeOverlay(this.p.overlay); return; }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(s) {
    return popup(s, this.p, this.st, { handle: this.handle, choose: (g, x, cx) => this.choose(g, x, cx), key: (e, flat, cx) => this.key(e, flat, cx) });
  }
}

const PLACEHOLDER = { assignee: "Filter users", label: "Filter labels", worker: "Filter agents" };
const TITLE = { assignee: "Filter by assignee", label: "Filter by label", worker: "Filter by agent", state: "Filter by state" };

/**
 * A GitHub-style filter menu (props.menu === "filter", design §8): search, checkmark rows, selected first.
 * p: { kind, data, current, nonce, owner, overlay }. Assignee, Worker and State pick one and close; Label toggles
 * (Space or click) and stays open. Each change goes back at once as { key, value } (null clears).
 */
export class FilterPopup {
  constructor(handle, p = props() ?? {}) {
    this.p = p;
    this.handle = handle;
    this.seq = 0;
    this.current = { ...(p.current ?? {}) };
    this.st = { at: 0, query: "" };
    if (p.kind !== "state") {
      this.st.input = InputState.new({ placeholder: PLACEHOLDER[p.kind] ?? "Filter" });
      this.st.input.on("change", (_e, cx) => { this.st.query = this.st.input.value(); this.st.at = 0; cx.notify(); });
      this.st.input.focus();
    } else handle?.focus();
  }

  menu() { return filterMenu(this.p.kind, this.p.data, this.current, this.st.query); }

  send(value) { setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: ++this.seq, value: { key: this.p.kind, value } }); }

  choose(row, cx) {
    this.send(row.value);
    if (this.p.kind === "label") { this.current = setFilter(this.current, "label", row.value); cx?.notify(); return; }
    closeOverlay(this.p.overlay);
  }

  clear(cx) { this.send(null); this.current = setFilter(this.current, this.p.kind, null); if (this.p.kind === "label") cx?.notify(); else closeOverlay(this.p.overlay); }

  key(e, rows, cx) {
    const k = e.keystroke ?? e.key;
    if (k === "down") this.st.at = Math.min(rows.length - 1, this.st.at + 1);
    else if (k === "up") this.st.at = Math.max(0, this.st.at - 1);
    else if (k === "space" && this.p.kind === "label" && rows[this.st.at]) this.choose(rows[this.st.at], cx);
    else if (k === "enter") { if (this.p.kind === "label") closeOverlay(this.p.overlay); else if (rows[this.st.at]) this.choose(rows[this.st.at], cx); return; }
    else if (k === "escape") { closeOverlay(this.p.overlay); return; }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(s) {
    const m = this.menu();
    const set = this.p.kind === "label" ? (this.current.label ?? []).length > 0 : this.p.kind === "state" ? !!this.current.state && this.current.state !== "all" : !!this.current[this.p.kind];
    return filterMenuView(s, m, { title: TITLE[this.p.kind], set, at: this.st.at, input: this.st.input, handle: this.handle,
      onRow: (row, cx) => this.choose(row, cx), onClear: (cx) => this.clear(cx), onKey: (e, cx) => this.key(e, m.rows, cx) });
  }
}

/**
 * The Sort menu (props.menu === "sort"). p: { current: "key:dir" | "board", nonce, owner, overlay }.
 * A key keeps the menu open (its default direction applies); a direction or Reset closes it. Picks go back as the value string.
 */
export class SortPopup {
  constructor(handle, p = props() ?? {}) {
    this.p = p;
    this.handle = handle;
    this.seq = 0;
    this.current = formatSort(parseSort(p.current));
    this.at = Math.max(0, this.rows().findIndex((r) => r.kind === "key" && r.on)); // start on the checked key
    handle?.focus();
  }

  menu() { return sortMenu(parseSort(this.current)); }
  rows(m = this.menu()) { return [...m.keys, ...(m.order ?? [])]; }

  choose(row, cx) {
    const { value, close } = sortChoice(parseSort(this.current), row);
    setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: ++this.seq, value });
    if (close) { closeOverlay(this.p.overlay); return; }
    this.current = value;
    cx?.notify();
  }

  key(e, cx) {
    const k = e.keystroke ?? e.key;
    const rows = this.rows();
    if (k === "down") this.at = Math.min(rows.length - 1, this.at + 1);
    else if (k === "up") this.at = Math.max(0, this.at - 1);
    else if (k === "enter") { if (rows[this.at]) this.choose(rows[this.at], cx); return; }
    else if (k === "escape") { closeOverlay(this.p.overlay); return; }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(s) {
    return sortMenuView(s, this.menu(), { at: this.at, handle: this.handle, onRow: (r, cx) => this.choose(r, cx), onReset: (cx) => this.choose({ kind: "reset" }, cx), onKey: (e, cx) => this.key(e, cx) });
  }
}

/** Height of the Agents popup: the h30 header, one 46 px row per agent, the footnote and padding. */
export const agentsPopupHeight = (n) => 10 + 30 + Math.max(1, n) * 46 + 26;

/**
 * "Agents on #10" (props.menu === "issueAgents", spec 2026-11-23 §4). p: agentsPopup(issue, rows) + { nonce, owner, overlay }.
 * The first (most urgent) row starts selected. ↑↓ move, ↵ or a click goes to the terminal, Space or the eye peeks, Esc closes.
 * A choice goes back as { how: "go" | "peek", agent }; the copy that asked runs it against the live panes (agentAction).
 */
export class AgentsPopup {
  constructor(handle, p = props() ?? {}) {
    this.p = p;
    this.handle = handle;
    this.seq = 0;
    this.at = Math.max(0, (p.rows ?? []).findIndex((r) => r.selected));
    handle?.focus();
  }

  choose(row, how) {
    if (!row) return;
    setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: ++this.seq, value: { how, agent: row.agent } });
    closeOverlay(this.p.overlay);
  }

  key(e, cx) {
    const k = e.keystroke ?? e.key, rows = this.p.rows ?? [];
    if (k === "down") this.at = Math.min(rows.length - 1, this.at + 1);
    else if (k === "up") this.at = Math.max(0, this.at - 1);
    else if (k === "enter") { this.choose(rows[this.at], "go"); return; }
    else if (k === "space") { this.choose(rows[this.at], "peek"); return; }
    else if (k === "escape") { closeOverlay(this.p.overlay); return; }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(s) {
    const mono = (el) => (s.mono ? el.font_family(s.mono) : el);
    const rows = (this.p.rows ?? []).map((r, n) => h_flex().id(`agp-${r.key}`).min_h(46).px(8).gap(10).flex_none().items_center().rounded(s.rad(7)).cursor_pointer()
      .when(n === this.at, (el) => el.bg(s.win98 ? s.r.selectedBg : s.r.rowHover))
      .hover((el) => el.bg(s.r.rowHover))
      .on_click(() => this.choose(r, "go"))
      .child(agentIcon(s, r.program, r.status, 14, { surface: n === this.at ? s.r.rowHover : s.r.popoverBg }))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(mono(div().min_w(0).truncate().text_size(s.ts(12.5)).text_color(n === this.at && s.win98 ? s.r.selectedFg : s.r.text).child(r.name)))
          .when(r.role != null, (x) => x.child(tag(s, r.role))))
        .child(div().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(r.line)))
      .child(iconButton(s, `agp-eye-${r.key}`, "eye", () => this.choose(r, "peek"), { size: 13, tooltip: "Peek ( Space )" })));
    return v_flex().id("agents-popup").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx)).w_full().p(5).bg(s.r.popoverBg)
      .child(h_flex().h(30).px(8).gap(6).items_center()
        .child(div().text_size(s.ts(12)).font_semibold().text_color(s.r.text).child(this.p.title ?? "Agents"))
        .child(div().text_size(s.ts(12)).text_color(s.r.sec).child(String(this.p.count ?? rows.length))))
      .children(rows)
      .child(div().px(8).pt(6).pb(2).text_size(s.ts(11)).text_color(s.r.sec).child("↵ go to terminal · space peek · esc close"));
  }
}
