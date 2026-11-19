// herdr-gh-sync pane: the hub's board, live. Roles: the docked copy (board), a split copy
// (props.issue: one issue), and popup/dialog copies (props.menu / props.dialog) that return
// results through setShared. Every decision is in ./lib (tested with bun); ./ui only draws.
import { View } from "gpui-kit";
import { checking, readTextFile, home, exec, machines, agents, props, shared, setShared, run, settings } from "herdr";
import { WebSocket } from "websocket";
import { createApi, parseConfig, AuthError, UnreachableError } from "./lib/api.js";
import { createLive, wsUrl } from "./lib/live.js";
import { createModel } from "./lib/model.js";
import { createNav, createPicks } from "./lib/nav.js";
import { breakpoint, heightMode, unzoom } from "./lib/layout.js";
import { bannerView, headerView, screenFor } from "./lib/view.js";
import { cycleStrip as cycleText, issueId } from "./lib/format.js";
import { SAMPLE_ISSUES, SAMPLE_META, SAMPLE_SYNC } from "./lib/sample.js";
import { style, v_flex, div } from "./ui/kit.js";
import { header } from "./ui/header.js";
import { cycleStrip } from "./ui/cycle.js";
import { banners } from "./ui/banner.js";
import * as states from "./ui/states.js";

/** on_size_change reports logical px; Task 1 could not measure zoom (see the plan's Deviations). */
const WIDTH_INCLUDES_ZOOM = true;
const CONFIG = () => `${home()}/.config/herdr-gh-sync/config.json`;
export const PICK_KEY = "herdr-gh-sync.pick";

export default class Pane extends View {
  init(p, cx) {
    this.props = p ?? {};
    this.role = this.props.menu ? "menu" : this.props.dialog ? "dialog" : this.props.issue ? "split" : "main";
    this.handle = cx.focus_handle();
    this.size = { width: 340, height: 800 };
    if (this.role === "menu" || this.role === "dialog") return;
    this.owner = `${this.role}-${Math.random().toString(36).slice(2, 10)}`;
    this.nav = createNav();
    if (this.role === "split") this.nav.push({ kind: "issue", id: String(this.props.issue) });
    this.picks = createPicks(this.owner);
    this.model = createModel({});
    this.connection = "connecting";
    this.hostnames = new Map();
    this.now = Date.now();
    if (checking()) { this.loadSample(); return; }
    cx.timer.every(60_000, (cx) => { this.model.tick(); this.now = Date.now(); cx.notify(); });
    cx.timer.every(10_000, (cx) => { if (!this.cfg || this.connection === "refused") this.loadConfig(cx); });
    this.loadConfig(cx);
    this.resolveHosts(cx);
  }

  loadSample() {
    this.model.applySnapshot(SAMPLE_ISSUES, SAMPLE_META);
    this.model.setMe(SAMPLE_META.me);
    this.model.sync = SAMPLE_SYNC;
    this.model.connection("live");
    this.connection = "live";
    this.cfg = { hubUrl: "http://127.0.0.1:7418", token: "sample" };
  }

  // ------------------------------------------------------------------ connection

  loadConfig(cx) {
    cx.spawn(async (cx) => {
      const cfg = parseConfig(await readTextFile(CONFIG()).catch(() => null));
      if (!cfg) {
        if (this.cfg || this.connection !== "signedOut") { this.stopLive(); this.cfg = null; this.setConn("signedOut"); cx.notify(); }
        return;
      }
      if (this.cfg && cfg.hubUrl === this.cfg.hubUrl && cfg.token === this.cfg.token && this.connection !== "refused") return;
      this.connect(cx, cfg);
      cx.notify();
    });
  }

  connect(cx, cfg) {
    this.stopLive();
    if (this.cfg && this.cfg.hubUrl !== cfg.hubUrl) this.model.connection("signedOut"); // another hub: drop its copy
    this.cfg = cfg;
    this.api = createApi({ fetch: (url, o) => fetch(url, o), baseUrl: cfg.hubUrl, token: cfg.token });
    this.setConn("connecting");
    cx.spawn(async (cx) => {
      const live = createLive({
        connect: (url) => WebSocket.connect(url), url: wsUrl(cfg.hubUrl), token: cfg.token,
        onState: (st, info) => { this.setConn(st, info); cx.notify(); },
        onSnapshotRequired: (seq) => { void this.loadSnapshot(cx, seq); },
        onEvent: (e) => { this.onEvent(e); cx.notify(); },
        sleep: (ms) => cx.sleep(ms),
      });
      this.live = live;
      await live.done;
    });
  }

  stopLive() { this.live?.stop(); this.live = null; }

  setConn(st, info) {
    this.connection = st;
    this.retryIn = info?.retryIn ?? null;
    this.model.connection(st);
  }

  async loadSnapshot(cx, seq) {
    try {
      const [meta, issues, sync] = await Promise.all([this.api.meta(), this.api.list({}), this.api.sync()]);
      this.model.applySnapshot(issues, meta);
      this.model.setMe(meta.me);
      this.model.seq = seq;
      this.model.sync = sync;
      this.copyAt = Date.now();
      this.onSnapshot?.();
    } catch (e) {
      if (e instanceof AuthError) this.setConn("refused");
      else if (!(e instanceof UnreachableError)) console.log(`herdr-gh-sync: snapshot failed: ${e.message}`);
    }
    cx.notify();
  }

  onEvent(e) {
    this.model.applyEvent(e);
    if (e.type.startsWith("issue.") || e.type.startsWith("comment.")) this.copyAt = Date.now();
  }

  resolveHosts(cx) {
    cx.spawn(async (cx) => {
      try { this.hostnames.set(null, (await exec("hostname")).stdout.trim()); } catch { /* no hostname: no local matches */ }
      for (const m of machines()) {
        if (m.name == null || m.layout !== "ready") continue;
        try { this.hostnames.set(m.name, (await exec("hostname", [], { on: m.name, timeout: 5000 })).stdout.trim()); } catch { /* offline */ }
      }
      cx.notify();
    });
  }

  login() { run("terminal.open", { argv: ["hgs", "login"], place: "down" }); }

  async close() { this.stopLive(); }

  // ------------------------------------------------------------------ render

  layoutInfo() {
    const w = unzoom(this.size.width, Number(settings()?.zoom) || 1, WIDTH_INCLUDES_ZOOM);
    return { w, h: this.size.height, bp: breakpoint(w), hm: heightMode(this.size.height) };
  }

  render(cx) {
    const s = style();
    const L = this.layoutInfo();
    const view = this.nav.top();
    const screen = screenFor({ connection: this.connection, hasSnapshot: this.model.hasSnapshot, view });
    const sync = this.model.sync;
    const h = headerView({ view, bp: L.bp, h: L.h, filtersActive: 0, sync: screen === "board" || screen === "issue" ? sync : null, connection: this.connection, split: this.role === "split" });
    const bannerList = this.model.hasSnapshot ? bannerView(sync, this.connection, L.h, { copyAt: this.copyAt, retryIn: this.retryIn }) : [];
    const title = this.model.meta?.project?.title || "herdr-gh-sync";
    let root = v_flex().id("root").size_full().min_h(0).overflow_hidden().bg(s.r.paneBg).text_color(s.r.text).text_size(s.ts(13))
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .track_focus(this.handle);
    if (this.role === "main") root = root.rounded(s.rad(10)).border_1().border_color(s.r.divider);
    return root
      .child(header(s, h, { title, subtitle: "· Board", onIcon: (name, e, cx) => this.onIcon(name, e, cx), cycleTip: sync ? cycleText(sync, "wide", this.now) : "" }))
      .when(h.cycle === "strip", (x) => x.child(cycleStrip(s, cycleText(sync, L.bp, this.now), this.connection)))
      .child(banners(s, bannerList))
      .child(this.body(s, screen, L, cx));
  }

  onIcon(name, _e, cx) {
    if (name === "back") this.nav.back();
    else if (name === "settings") this.nav.push({ kind: "settings" });
    cx.notify();
  }

  body(s, screen, L, cx) {
    switch (screen) {
      case "signedOut": return states.signedOut(s, () => this.login());
      case "refused": return states.refused(s, () => this.login());
      case "unreachable": return states.unreachable(s, this.retryIn != null ? `Reconnecting · next try in ${this.retryIn} s` : "Reconnecting…");
      case "loading": return states.skeleton(s);
      default: return v_flex().flex_1().p(14).gap(4).text_color(s.r.textMuted)
        .children(this.model.all().slice(0, 20).map((i) => div().truncate().child(`${issueId(i)} ${i.fields.title}`)));
    }
  }
}
