// Wires the page together.

import { loopFileName, textFileName } from "../lib/filename.ts";
import {
  collapseAll,
  depthOf,
  expandAll,
  formatOpen,
  parseOpen,
  parsePath,
  type TeleNode,
  teleRoot,
  toggleAt,
} from "../lib/tele.ts";
import { addressFor, buildHash, parseHash, viewFromQuery } from "../lib/url.ts";
import {
  type CycleView,
  DEFAULT_VIEW,
  MAX_DEPTH,
  type Result,
  type SentenceToken,
  type ViewId,
} from "../protocol.ts";
import { DictClient } from "./client.ts";
import { rollTo } from "./counter.ts";
import { type Anchor, Dock, goingBack, replaceAddress } from "./dock.ts";
import { $, copyLater, copyText, inWeChat, reducedMotion, toast } from "./dom.ts";
import type { Locale } from "./locale.ts";
import { drawLoopImage, loopOf } from "./loop-card.ts";
import { drawShareImage } from "./share.ts";
import { LayersView } from "./views/layers.ts";
import { TeleView } from "./views/tele.ts";
import type { View, ViewHost } from "./views/view.ts";

interface Highlights {
  set(name: string, value: unknown): void;
  delete(name: string): void;
}
declare const Highlight: { new (...ranges: Range[]): unknown } | undefined;

function highlights(): Highlights | null {
  const css = (globalThis as { CSS?: { highlights?: Highlights } }).CSS;
  return css?.highlights && typeof Highlight === "function" ? css.highlights : null;
}

/** Text node and offset under a point, using whichever API the browser has. */
function caretAt(x: number, y: number): { node: Text; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (typeof doc.caretPositionFromPoint === "function") {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node as Text;
  // The caret lands between characters; pick the one actually under the pointer.
  if (offset > 0) {
    const r = document.createRange();
    r.setStart(text, offset);
    r.setEnd(text, Math.min(text.length, offset + 1));
    const box = r.getBoundingClientRect();
    if (!(x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) offset -= 1;
  }
  return { node: text, offset: Math.max(0, Math.min(text.length - 1, offset)) };
}

/** How far either side of a click the word lookup looks; enough for any headword. */
const LOOK = 48;

export class App {
  private readonly locale: Locale;
  private readonly client: DictClient;
  private readonly dock: Dock;
  private readonly input = $<HTMLInputElement>("q");
  private readonly go = $<HTMLButtonElement>("go");
  private readonly hint = $("hint");
  private readonly result = $("result");
  private readonly wall = $("wall");
  private readonly wallBox = $("wall-box");
  private readonly more = $<HTMLButtonElement>("more");
  private readonly less = $<HTMLButtonElement>("less");
  private readonly views = new Map<ViewId, View>();

  private view: ViewId = DEFAULT_VIEW;
  private text = "";
  private depth = 1;
  /** Which words are open in the telescopic view */
  private tele: TeleNode = teleRoot(1);
  private shown: Result | null = null;
  private pending = false;
  private failed = false;
  private imageUrl = "";
  private imageName = "";
  /** What made the image, for focus to go back to */
  private imageFrom: HTMLElement | null = null;
  /** On a phone, where the text box sat on screen when the display was switched. */
  private boxTop: number | null = null;
  /** View width from the last layout; reading clientWidth mid-render would force a relayout of the old text. */
  private wallWidth = 0;

  constructor(locale: Locale) {
    this.locale = locale;
    this.dock = new Dock(locale);
    this.client = new DictClient(locale.createWorker, {
      ready: (info) => {
        // Exposed for the performance checks in scripts/perf.mjs.
        document.documentElement.dataset.dictMs = `${info.loadMs.toFixed(0)}/${info.parseMs.toFixed(0)}`;
        this.onReady();
      },
      failed: (message) => this.onFailed(message),
      result: (r) => this.onResult(r),
    });
  }

  private host(): ViewHost {
    return {
      locale: this.locale,
      box: this.wallBox,
      root: this.wall,
      width: () => this.wallWidth || this.wall.clientWidth,
      pointAt: (x, y) => void this.pointAt(x, y),
      toggle: (path, from) => this.toggle(path, from),
    };
  }

  private viewOf(id: ViewId): View {
    let v = this.views.get(id);
    if (!v) {
      const host = this.host();
      v = id === "layers" ? new LayersView(host) : new TeleView(host);
      this.views.set(id, v);
    }
    return v;
  }

  init(): void {
    if (typeof ResizeObserver === "function") {
      new ResizeObserver((entries) => {
        for (const e of entries) this.wallWidth = e.contentRect.width;
      }).observe(this.wall);
      // Sticky bars: whatever gets focus or is scrolled to lands below them, not under them.
      const height = (e: ResizeObserverEntry) =>
        `${e.borderBoxSize?.[0]?.blockSize ?? (e.target as HTMLElement).offsetHeight}px`;
      new ResizeObserver(([e]) => {
        if (e) this.wallBox.style.setProperty("--bar-h", height(e));
      }).observe($("sentence"));
      new ResizeObserver(([e]) => {
        if (e) document.documentElement.style.setProperty("--stats-h", height(e));
      }).observe($("stats"));
    }
    // Chrome leaves a control that gets keyboard focus where it is if any of it
    // shows, even half under the sticky numbers: move it out from under them.
    document.addEventListener("focusin", (e) => {
      const el = e.target;
      const stats = $("stats");
      if (!(el instanceof HTMLElement) || stats.contains(el) || !el.matches(":focus-visible")) return;
      if (getComputedStyle(stats).position !== "sticky") return;
      const under = stats.getBoundingClientRect().bottom + 8 - el.getBoundingClientRect().top;
      if (under > 0 && el.getBoundingClientRect().bottom > 0) window.scrollBy({ top: -under });
    });
    $("ask").addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit(this.input.value);
    });
    this.input.addEventListener("input", () => this.checkLength());
    for (const chip of document.querySelectorAll<HTMLButtonElement>(".chip")) {
      chip.addEventListener("click", () => {
        this.input.value = chip.dataset.q ?? "";
        this.submit(this.input.value);
      });
    }
    this.more.addEventListener("click", () => this.step(1));
    this.less.addEventListener("click", () => this.step(-1));
    this.wall.addEventListener("click", (e) => {
      const view = this.shown ? this.viewOf(this.shown.view) : null;
      if (view?.click?.(e)) return;
      if (view && view.id !== "tele") void this.pointAt(e.clientX, e.clientY);
    });
    this.dock.onClose = () => highlights()?.delete("word");
    $("copy-link").addEventListener("click", () => void this.copyLink());
    $("copy-text").addEventListener("click", () => void this.copyAll());
    $("download-text").addEventListener("click", () => void this.downloadText());
    for (const b of document.querySelectorAll<HTMLButtonElement>("#view-switch button[data-view]")) {
      b.addEventListener("click", () => this.switchView(b.dataset.view === "layers" ? "layers" : "tele"));
    }
    $("make-image").addEventListener("click", () => this.makeImage());
    $("sheet-close").addEventListener("click", () => this.closeSheet());
    $("sheet-download").addEventListener("click", () => this.downloadImage());
    $("dock-download").addEventListener("click", () => this.downloadImage());
    // Long-pressing the image saves it there, and the sheet says so.
    if (inWeChat()) $("sheet-download").hidden = $("dock-download").hidden = true;
    $("sheet").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) this.closeSheet();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("sheet").hidden) {
        e.preventDefault();
        this.closeSheet();
      }
    });
    window.addEventListener("hashchange", () => this.fromHash());

    const fromLink = parseHash(location.hash, this.locale.maxLinkChars);
    this.view = viewFromQuery(location.search) ?? fromLink?.view ?? DEFAULT_VIEW;
    this.syncView();
    if (fromLink) {
      $("demo").hidden = true;
      this.input.value = fromLink.q;
      if (this.view === "tele") this.tele = parseOpen(fromLink.open ?? "", fromLink.d);
      this.holdPlace(fromLink.q, this.view === "tele" ? depthOf(this.tele) : Math.max(1, fromLink.d));
      this.client.start();
      this.request(fromLink.q, Math.max(1, fromLink.d));
    } else {
      this.startLater();
    }
  }

  /** The dictionary is over a megabyte; fetch it once the first screen has painted. */
  private startLater(): void {
    const kick = () => {
      const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
        .requestIdleCallback;
      if (idle) idle(() => this.client.start(), { timeout: 1200 });
      else window.setTimeout(() => this.client.start(), 200);
    };
    if (document.readyState === "complete") kick();
    else window.addEventListener("load", kick, { once: true });
    // Typing means they want it now.
    this.input.addEventListener("focus", () => this.client.start(), { once: true });
  }

  private onReady(): void {
    this.go.disabled = false;
    this.go.textContent = this.locale.t.expand;
    if (this.pending) {
      this.pending = false;
      this.send();
    } else if (this.hint.classList.contains("quiet")) {
      this.setHint("");
    }
  }

  /**
   * Opening a shared link: lay out the frame of the result right away, so the
   * page does not jump when the dictionary arrives and fills it in.
   */
  private holdPlace(text: string, depth: number): void {
    document.body.classList.add("arriving");
    this.showResult(true);
    $("s-depth").textContent = String(depth);
    $("s-count-label").textContent = this.locale.t.countLabel[this.view];
    for (const id of ["s-count", "s-ratio", "s-time", "s-book"]) {
      const el = document.getElementById(id);
      if (el) el.textContent = "…";
    }
    $("s-exact").textContent = this.locale.t.holding;
    $("s-stack").textContent = "";
    const sentence = document.createElement("span");
    sentence.textContent = text;
    $("sentence").replaceChildren(sentence);
  }

  private showResult(on: boolean): void {
    this.result.hidden = !on;
    document.body.classList.toggle("has-result", on);
  }

  private settle(): void {
    document.body.classList.remove("arriving");
  }

  private onFailed(message: string): void {
    this.settle();
    if (!this.shown) this.showResult(false);
    this.failed = true;
    this.go.disabled = true;
    this.go.textContent = this.locale.t.noDict;
    this.setHint(this.locale.t.dictFailed);
    console.warn("dictionary failed:", message);
  }

  private setHint(message: string, quiet = false): void {
    this.hint.textContent = message;
    delete this.hint.dataset.kind;
    this.hint.classList.toggle("quiet", quiet);
  }

  private checkLength(): boolean {
    const { maxInput, t } = this.locale;
    const n = this.locale.countInput(this.input.value);
    const over = n > maxInput;
    this.input.setAttribute("aria-invalid", String(over));
    if (over) {
      this.setHint(t.tooLong(n, maxInput));
      this.hint.dataset.kind = "length";
    } else if (this.hint.dataset.kind === "length") this.setHint("");
    return !over;
  }

  /** A new sentence from the box or an example: one layer down in every view. */
  private submit(raw: string): void {
    const text = raw.trim();
    if (this.failed) return;
    if (text === "") {
      this.setHint(this.locale.t.empty);
      this.input.focus();
      return;
    }
    if (!this.checkLength()) return;
    this.dock.hide(false);
    this.tele = teleRoot(1);
    this.request(text, 1);
  }

  private request(text: string, depth: number): void {
    this.text = text;
    this.depth = Math.max(1, Math.min(MAX_DEPTH, depth));
    this.syncControls();
    if (!this.client.isReady) {
      this.pending = true;
      this.client.start();
      this.setHint(this.locale.t.waiting, true);
      return;
    }
    this.send();
  }

  private send(): void {
    if (this.view === "tele") this.client.expand(this.text, this.tele.rest, "tele", formatOpen(this.tele));
    else this.client.expand(this.text, this.depth, this.view);
  }

  /** The depth the page shows: for telescopic text, the deepest open word. */
  private shownDepth(): number {
    return this.view === "tele" ? depthOf(this.tele) : this.depth;
  }

  /** The switch and the box say which view is on. */
  private syncView(): void {
    this.wallBox.dataset.view = this.view;
    for (const b of document.querySelectorAll<HTMLButtonElement>("#view-switch button[data-view]")) {
      b.setAttribute("aria-pressed", String(b.dataset.view === this.view));
    }
  }

  /**
   * The same sentence at the same depth, shown the other way. Words opened by
   * hand come back when the depth was not changed in between.
   */
  private switchView(view: ViewId): void {
    if (view === this.view) return;
    const depth = this.shownDepth();
    if (view === "layers") this.depth = Math.max(1, depth);
    else if (depthOf(this.tele) !== depth) this.tele = teleRoot(depth);
    this.view = view;
    this.syncView();
    const text = this.shown?.text ?? this.text;
    if (text === "") return;
    if (!this.dock.docked) {
      this.dock.hide(false);
      // At the very top of the page it stays at the top; further down, the text box stays put.
      this.boxTop = this.shown && window.scrollY > 0 ? this.wallBox.getBoundingClientRect().top : null;
    }
    this.request(text, this.view === "tele" ? this.tele.rest : this.depth);
  }

  private step(delta: number): void {
    // Before the first result (a shared link still loading) the pending request counts.
    const text = this.shown?.text ?? this.text;
    if (text === "") return;
    if (this.view === "tele") {
      const next = delta > 0 ? expandAll(this.tele) : collapseAll(this.tele);
      if (depthOf(next) > MAX_DEPTH) return;
      this.tele = next;
    } else {
      const next = Math.max(1, Math.min(MAX_DEPTH, this.depth + delta));
      if (next === this.depth) return;
      this.depth = next;
    }
    if (!this.dock.docked) this.dock.hide(false);
    this.request(text, this.depth);
    $("s-depth").textContent = String(this.shownDepth());
  }

  /** Telescopic text: a word opened or folded back by hand. */
  private toggle(path: string, from: HTMLElement): void {
    const text = this.shown?.text;
    if (!text) return;
    const next = toggleAt(this.tele, parsePath(path));
    if (depthOf(next) > MAX_DEPTH) return;
    this.tele = next;
    this.request(text, this.depth);
    // On a wide screen the rail has room to say what the word means; a phone keeps the text clear.
    if (from.classList.contains("tw") && this.dock.docked) {
      const word = from.textContent ?? "";
      void this.client.lookup(word).then((entry) => {
        if (entry) this.dock.showEntry(entry, null);
      });
    }
  }

  private syncControls(): void {
    const d = this.shownDepth();
    this.less.disabled = this.view === "tele" ? d <= 0 : d <= 1;
    this.more.disabled = d >= MAX_DEPTH;
    this.more.textContent = d >= MAX_DEPTH ? this.locale.t.atBottom(MAX_DEPTH) : this.locale.t.more;
  }

  private onResult(r: Result): void {
    this.settle();
    if (r.plain) {
      this.setHint(this.locale.t.plain);
      this.showResult(false);
      this.shown = null;
      return;
    }
    this.setHint("");
    const prev = this.shown;
    const t0 = performance.now();

    this.showResult(true);
    $("demo").hidden = true;
    this.wallBox.dataset.view = r.view;
    const view = this.viewOf(r.view);
    if (r.payload.view === "tele") this.tele = parseOpen(r.payload.open, r.payload.d);
    else this.depth = r.depth;
    // The same sentence shown the other way is not a new result: nothing jumps, the entry stays.
    const sameSentence = prev !== null && prev.text === r.text;
    const sameText = sameSentence && prev.view === r.view;
    if (!sameText) highlights()?.delete("word");
    if (!sameSentence) this.dock.hide(false);

    this.renderStats(r, sameSentence && prev ? BigInt(prev.total) : BigInt(r.inputLength));
    this.renderSentence(r.sentence);
    const rendered = view.render(r, prev);
    view.decorateSentence?.($("sentence"), r);
    this.wall.dataset.nodes = String(rendered.nodes);

    const tail = $("tail");
    tail.hidden = rendered.tail === null;
    tail.textContent = rendered.tail
      ? this.locale.t.tail(r.view, rendered.tail.shown, rendered.tail.rest)
      : "";

    this.renderCycles(r.cycles);
    // Switched to the other display on a phone: the box stays where it was on screen, even if
    // the lines above it changed.
    if (this.boxTop !== null && sameSentence && !sameText) {
      const moved = this.wallBox.getBoundingClientRect().top - this.boxTop;
      if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" as ScrollBehavior });
    }
    this.boxTop = null;
    this.shown = r;
    this.syncControls();
    this.writeAddress(r);
    this.wall.dataset.renderMs = (performance.now() - t0).toFixed(1);
    this.wall.dataset.workerMs = `${r.timing.lengthMs.toFixed(1)}/${r.timing.renderMs.toFixed(1)}`;
    // Next frame, so scrolling rides on the layout the browser does anyway.
    requestAnimationFrame(() => view.settle?.(r, prev));

    if (!sameSentence && !this.dock.docked) {
      // On a phone, bring the numbers into view; the desktop rail always has them under the box.
      const stats = $("stats");
      const top = stats.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.5) {
        stats.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
      }
    }
  }

  private renderStats(r: Result, from: bigint): void {
    const { t } = this.locale;
    const total = BigInt(r.total);
    const depth = r.payload.view === "tele" ? r.payload.depth : r.depth;
    $("s-depth").textContent = String(depth);
    $("s-count-label").textContent = t.countLabel[r.view];
    const count = $("s-count");
    count.dataset.total = String(total);
    rollTo(count, from, total, t.count);
    $("s-ratio").textContent = t.ratio(total, r.inputLength);
    $("s-time").textContent = t.time(total);
    const book = document.getElementById("s-book");
    if (book && t.book) book.textContent = t.book(total);
    $("s-exact").textContent = t.exact(r.view, total, { depth });
    $("s-stack").textContent = t.stack(total);
    this.renderFileCap(total);
  }

  /** Says, before the download, that a file holds only so much of a text this long. */
  private renderFileCap(total: bigint): void {
    const cap = BigInt(this.locale.textCaps.download);
    const note = $("file-cap");
    const button = $("download-text");
    note.hidden = total <= cap;
    if (note.hidden) note.replaceChildren();
    else {
      const [warning, detail] = this.locale.t.fileCap(total, cap);
      const strong = document.createElement("strong");
      strong.textContent = warning;
      note.replaceChildren(strong, detail);
    }
    if (note.hidden) button.removeAttribute("aria-describedby");
    else button.setAttribute("aria-describedby", "file-cap");
  }

  private renderSentence(tokens: SentenceToken[]): void {
    const el = $("sentence");
    el.replaceChildren();
    const line = document.createElement("p");
    line.className = "sentence-line";
    tokens.forEach((t, i) => {
      if (t.word) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = t.text;
        b.dataset.i = String(i);
        b.setAttribute("aria-label", this.locale.t.showDefinition(t.text));
        b.addEventListener("click", () => void this.showWord(t.text, b));
        line.append(b);
      } else {
        const s = document.createElement("span");
        s.textContent = t.text;
        s.dataset.i = String(i);
        line.append(s);
      }
    });
    el.append(line);
  }

  private renderCycles(cycles: CycleView[]): void {
    const list = $("cycles");
    list.replaceChildren();
    for (const c of cycles) {
      const li = document.createElement("li");
      const from = document.createElement("span");
      from.className = "from";
      from.textContent = c.word;
      li.append(from);
      const path = document.createElement("span");
      path.className = "path";
      if (c.path) {
        c.path.forEach((w, i) => {
          if (i > 0) {
            const arrow = document.createElement("span");
            arrow.className = "arrow";
            arrow.textContent = "→";
            arrow.setAttribute("aria-hidden", "true");
            path.append(arrow);
          }
          const hop = document.createElement("button");
          hop.type = "button";
          hop.className = "hop";
          hop.textContent = w;
          hop.addEventListener("click", () => void this.showWord(w, hop));
          path.append(hop);
        });
        const steps = document.createElement("span");
        steps.className = "sr-only";
        steps.textContent = this.locale.t.steps(c.path.length - 1);
        path.append(steps);
      } else {
        const none = document.createElement("span");
        none.className = "none";
        none.textContent = this.locale.t.noLoop;
        path.append(none);
      }
      li.append(path);
      const loop = loopOf(c);
      if (loop) {
        const make = document.createElement("button");
        make.type = "button";
        make.className = "loop-image";
        make.textContent = this.locale.t.loopImage;
        make.setAttribute("aria-label", this.locale.t.loopImageLabel(c.word));
        make.addEventListener("click", () => this.makeLoopImage(c, make));
        li.append(make);
      }
      list.append(li);
    }
  }

  private async showWord(word: string, from: HTMLElement): Promise<void> {
    const entry = await this.client.lookup(word);
    if (!entry) return;
    highlights()?.delete("word");
    this.dock.showEntry(entry, { el: from, rect: () => from.getBoundingClientRect() });
  }

  private async pointAt(x: number, y: number): Promise<void> {
    if (!this.client.isReady) return;
    const hit = caretAt(x, y);
    if (!hit || !this.wall.contains(hit.node)) return;
    // Only the text around the click goes to the worker: a layer can be fifty thousand characters long.
    const from = Math.max(0, hit.offset - LOOK);
    const slice = hit.node.data.slice(from, hit.offset + LOOK);
    const entry = await this.client.lookupAt(slice, hit.offset - from);
    if (!hit.node.isConnected) return;
    let start: number;
    let end: number;
    if (entry && entry.start !== undefined && entry.end !== undefined) {
      start = from + entry.start;
      end = Math.min(hit.node.length, from + entry.end);
    } else {
      // Not a dictionary word: if it is a word at all, say why it never changes.
      const word = this.wordAround(hit.node.data, hit.offset);
      if (!word) {
        if (!this.dock.docked) this.dock.hide(false);
        return;
      }
      [start, end] = word;
    }
    const range = document.createRange();
    range.setStart(hit.node, start);
    range.setEnd(hit.node, end);
    const hl = highlights();
    if (hl) hl.set("word", new (Highlight as { new (...r: Range[]): unknown })(range));
    const anchor: Anchor = {
      el: hit.node.parentElement,
      rect: () => (range.startContainer.isConnected ? range.getBoundingClientRect() : null),
    };
    if (entry) this.dock.showEntry(entry, anchor);
    else this.dock.showMissing(range.toString(), anchor);
  }

  /** The letters around an offset: one character in Chinese, the whole word in English. */
  private wordAround(text: string, at: number): [number, number] | null {
    const letter = /[\p{L}\p{M}]/u;
    if (!letter.test(text[at] ?? "")) return null;
    if (this.locale.lang !== "en") {
      const ch = text.codePointAt(at) ?? 0;
      return [at, at + (ch > 0xffff ? 2 : 1)];
    }
    const inWord = /[\p{L}\p{M}\p{N}'’-]/u;
    let s = at;
    let e = at + 1;
    while (s > 0 && inWord.test(text[s - 1] ?? "")) s--;
    while (e < text.length && inWord.test(text[e] ?? "")) e++;
    return [s, e];
  }

  /** The address for a result: ?view= for the layers, the sentence and depth in the hash. */
  private writeAddress(r: Result): void {
    const hash = buildHash({
      q: r.text,
      d: r.payload.view === "tele" ? r.payload.d : r.depth,
      ...(r.payload.view === "tele" && r.payload.open ? { open: r.payload.open } : {}),
    });
    replaceAddress(addressFor(location.pathname, location.search, r.view, hash));
  }

  private fromHash(): void {
    if (goingBack()) return;
    const state = parseHash(location.hash, this.locale.maxLinkChars);
    if (!state) return;
    const view = viewFromQuery(location.search) ?? state.view ?? this.view;
    const tele = view === "tele" ? parseOpen(state.open ?? "", state.d) : null;
    const s = this.shown;
    if (s && state.q === s.text && view === s.view) {
      // What is on screen already; only the address is tidied, e.g. an old view= dropped.
      const same =
        s.payload.view === "tele" && tele
          ? formatOpen(tele) === s.payload.open && tele.rest === s.payload.d
          : state.d === s.depth;
      if (same) {
        this.writeAddress(s);
        return;
      }
    }
    this.view = view;
    this.syncView();
    if (tele) this.tele = tele;
    this.input.value = state.q;
    this.dock.hide(false);
    this.request(state.q, Math.max(1, state.d));
  }

  private async copyLink(): Promise<void> {
    const ok = await copyText(location.href);
    toast(ok ? this.locale.t.linkCopied : this.locale.t.linkFailed);
  }

  /** What the worker needs to rebuild the text on screen in full. */
  private textAsk(r: Result) {
    return r.payload.view === "tele"
      ? { text: r.text, depth: r.payload.d, view: "tele" as const, open: r.payload.open }
      : { text: r.text, depth: r.depth, view: "layers" as const };
  }

  /** The depth a file name and the stats bar give for a result. */
  private depthOf(r: Result): number {
    return r.payload.view === "tele" ? r.payload.depth : r.depth;
  }

  /** Copies the whole text; past what a clipboard takes, offers the file instead. */
  private async copyAll(): Promise<void> {
    const r = this.shown;
    if (!r) return;
    const { t } = this.locale;
    let tooLong: bigint | null = null;
    const text = this.client.text({ purpose: "copy", ...this.textAsk(r) }).then((res) => {
      if (res?.tooLong) tooLong = BigInt(res.total);
      return res && !res.tooLong && res.content !== undefined ? res.content : null;
    });
    const how = await copyLater(text);
    const offer = { label: t.downloadText, run: () => void this.downloadText() };
    if (how === "copied") toast(t.textCopied);
    else if (tooLong !== null) toast(t.tooLongToCopy(tooLong), offer);
    else toast(t.textFailed, offer);
  }

  /** Saves the whole text as a UTF-8 file, built in the worker so the page never stalls. */
  private async downloadText(): Promise<void> {
    const r = this.shown;
    if (!r) return;
    const { t } = this.locale;
    if (inWeChat()) {
      toast(t.noFilesHere);
      return;
    }
    const button = $<HTMLButtonElement>("download-text");
    if (button.getAttribute("aria-busy") === "true") return;
    button.setAttribute("aria-busy", "true");
    const slow = window.setTimeout(() => toast(t.preparing), 400);
    const res = await this.client.text({ purpose: "download", ...this.textAsk(r) });
    window.clearTimeout(slow);
    button.removeAttribute("aria-busy");
    if (!res?.bytes) {
      toast(t.downloadFailed);
      return;
    }
    // A file cut short ends with the same warning the page shows under the buttons.
    const kept = BigInt(res.included);
    const omitted = BigInt(res.omitted);
    const end = omitted > 0n ? `\n\n${t.fileCap(kept + omitted, kept).join("")}\n` : "\n";
    const url = URL.createObjectURL(new Blob([res.bytes, end], { type: "text/plain;charset=utf-8" }));
    this.save(url, textFileName(this.locale.lang, r.text, this.depthOf(r)));
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (document.getElementById("toast")?.textContent === t.preparing) toast(t.textSaved);
  }

  private save(url: string, name: string): void {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
  }

  private makeImage(): void {
    const r = this.shown;
    if (!r) return;
    const depth = this.depthOf(r);
    let url: string;
    try {
      url = drawShareImage(
        {
          sentence: r.text,
          view: r.view,
          depth,
          total: BigInt(r.total),
          inputLength: r.inputLength,
          excerpt: this.viewOf(r.view).excerpt(r),
        },
        this.locale,
      );
    } catch {
      toast(this.locale.t.imageFailed);
      return;
    }
    this.present(
      url,
      this.locale.t.imageAlt(r.text, depth),
      textFileName(this.locale.lang, r.text, depth).replace(/\.txt$/, ".png"),
      $("make-image"),
    );
  }

  private makeLoopImage(c: CycleView, from: HTMLElement): void {
    const loop = loopOf(c);
    if (!loop) return;
    let url: string;
    try {
      url = drawLoopImage(loop, this.locale);
    } catch {
      toast(this.locale.t.imageFailed);
      return;
    }
    const word = loop.path[0] as string;
    this.present(
      url,
      this.locale.t.loopAlt(word, loop.steps.length),
      loopFileName(this.locale.lang, word),
      from,
    );
  }

  /** Shows an image in the dock on a desktop, in the sheet elsewhere. */
  private present(url: string, alt: string, name: string, from: HTMLElement): void {
    this.imageUrl = url;
    this.imageName = name;
    this.imageFrom = from;
    if (this.dock.docked) {
      highlights()?.delete("word");
      this.dock.showImage(url, alt, from);
      return;
    }
    const img = $<HTMLImageElement>("sheet-img");
    img.src = url;
    img.alt = alt;
    $("sheet").hidden = false;
    $("sheet-close").focus();
  }

  private downloadImage(): void {
    if (this.imageUrl) this.save(this.imageUrl, this.imageName);
  }

  private closeSheet(): void {
    $("sheet").hidden = true;
    const back = this.imageFrom?.isConnected ? this.imageFrom : $("make-image");
    back.focus();
  }
}
