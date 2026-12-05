// Telescopic text: click a word and it turns into its definition, right where
// it stood. Every word that can open is quietly underlined; an opened passage
// carries the word it replaced in small type above its start, and clicking
// that puts the word back.

import type { Result } from "../../protocol.ts";
import { wallFontSize } from "../wall.ts";
import { type Para, type Rendered, type Run, samePrev, type View, type ViewHost } from "./view.ts";

const LEVELS = 6;

function payload(r: Result) {
  if (r.payload.view !== "tele") throw new Error("not a telescopic result");
  return r.payload;
}

export class TeleView implements View {
  readonly id = "tele" as const;
  private readonly host: ViewHost;
  /** After a click: which element to put focus back on once the new text is in. */
  private refocus: { path: string; kind: "fold" | "word" } | null = null;
  private keepScroll = 0;
  /**
   * Where the box was last scrolled to. Reading scrollTop while rendering would
   * force a layout of the whole old text, after the numbers above it changed.
   */
  private scrolled = 0;

  constructor(host: ViewHost) {
    this.host = host;
    host.box.addEventListener(
      "scroll",
      () => {
        this.scrolled = host.box.scrollTop;
      },
      { passive: true },
    );
  }

  render(r: Result, previous: Result | null): Rendered {
    const p = payload(r);
    const { root, locale } = this.host;
    const { t } = locale;
    this.keepScroll = samePrev(r, previous) ? this.scrolled : 0;
    const size = wallFontSize(p.shown * locale.wallScale);
    root.style.setProperty("--wall-size", `${size}px`);

    const top = document.createElement("div");
    top.className = "tele";
    const stack: HTMLElement[] = [top];
    let nodes = 1;
    for (const item of p.items) {
      const parent = stack[stack.length - 1] as HTMLElement;
      if (typeof item === "string") {
        parent.append(item);
        nodes++;
      } else if (item === 0) {
        if (stack.length > 1) stack.pop();
      } else if ("w" in item) {
        if (item.x) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "tw";
          b.dataset.p = item.p;
          b.textContent = item.w;
          b.setAttribute("aria-label", t.openWord(item.w));
          parent.append(b);
          nodes += 2;
        } else {
          parent.append(item.w);
          nodes++;
        }
      } else {
        const run = document.createElement("span");
        run.className = `run l${Math.min(LEVELS, item.l)}${item.s ? " own" : ""}`;
        run.dataset.p = item.p;
        const fold = document.createElement("button");
        fold.type = "button";
        fold.className = "fold";
        fold.dataset.p = item.p;
        fold.textContent = item.o;
        fold.setAttribute("aria-label", t.foldWord(item.o));
        if (item.s) fold.title = t.supplementBadge;
        run.append(fold);
        parent.append(run);
        stack.push(run);
        nodes += 4;
      }
    }
    root.replaceChildren(top);
    const rest = BigInt(r.total) - BigInt(p.shown);
    return { tail: p.truncated ? { shown: BigInt(p.shown), rest } : null, nodes };
  }

  settle(): void {
    const { box, root } = this.host;
    box.scrollTop = this.keepScroll;
    this.scrolled = this.keepScroll;
    const want = this.refocus;
    this.refocus = null;
    if (!want) return;
    const sel = want.kind === "fold" ? `.fold[data-p="${want.path}"]` : `.tw[data-p="${want.path}"]`;
    root.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
  }

  click(e: MouseEvent): boolean {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.tw, button.fold");
    if (!b?.dataset.p) return true;
    // Opening puts focus on the little word that folds it back, and folding on the word again.
    this.refocus = { path: b.dataset.p, kind: b.classList.contains("tw") ? "fold" : "word" };
    this.host.toggle(b.dataset.p, b);
    return true;
  }

  excerpt(r: Result): Para[] {
    const runs: Run[] = [];
    let level = 0;
    let budget = 3000;
    for (const i of payload(r).items) {
      if (budget <= 0) break;
      if (i === 0) level = Math.max(0, level - 1);
      else if (typeof i === "string") {
        runs.push({ text: i, tint: Math.min(LEVELS, level) });
        budget -= i.length;
      } else if ("w" in i) {
        runs.push({ text: i.w, tint: Math.min(LEVELS, level) });
        budget -= i.w.length;
      } else {
        runs.push({ text: i.o, muted: true, sup: true });
        level++;
      }
    }
    return [{ runs }];
  }
}
