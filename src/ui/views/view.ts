// What every view of a result provides, and what the page provides to it.

import type { Result, ViewId } from "../../protocol.ts";
import { pinnedBottom } from "../dom.ts";
import type { Locale } from "../locale.ts";

export interface ViewHost {
  readonly locale: Locale;
  /** The scrolling box the view lives in (#wall-box) */
  readonly box: HTMLElement;
  /** The view's own element (#wall) */
  readonly root: HTMLElement;
  /** Width of the view from the last layout, without forcing a new one. */
  width(): number;
  /** Shows the dictionary entry of the word under a point of the text. */
  pointAt(x: number, y: number): void;
  /** Telescopic text: opens or folds the word at a path. */
  toggle(path: string, from: HTMLElement): void;
}

export interface Rendered {
  /** Set when the text had to stop short of its exact length */
  tail: { shown: bigint; rest: bigint } | null;
  /** DOM nodes the view built, for the budget checks */
  nodes: number;
}

/** A run of text in the share image. */
export interface Run {
  text: string;
  /** Background tint step 1–6, or 0 for none */
  tint?: number;
  /** In the accent colour and bold: words of the original sentence */
  strong?: boolean;
  /** Small and grey: origin labels */
  muted?: boolean;
  /** Raised and small */
  sup?: boolean;
}

/** A paragraph of the share image's excerpt. */
export interface Para {
  runs: Run[];
  /** Font size relative to the excerpt's base size */
  scale?: number;
  /** Left indent in base font sizes */
  indent?: number;
}

export interface View {
  readonly id: ViewId;
  render(r: Result, prev: Result | null): Rendered;
  /** Runs once the new render is in the document: scrolling, focus. */
  settle?(r: Result, prev: Result | null): void;
  /** Adds what this view shows in the sentence bar (shares). */
  decorateSentence?(bar: HTMLElement, r: Result): void;
  /** Handles a click inside the view; false lets the page look up the word under it. */
  click?(e: MouseEvent): boolean;
  /** The start of the view, styled, for the share image. */
  excerpt(r: Result): Para[];
}

/** The same previous result in the same view: what a depth step or a click changes from. */
export function samePrev(r: Result, prev: Result | null): Result | null {
  return prev && prev.view === r.view && prev.text === r.text ? prev : null;
}

/** "71%", "4.5%", "<1%" */
export function percent(part: bigint, whole: bigint): string {
  if (whole <= 0n) return "0%";
  const bp = Number((part * 10_000n) / whole) / 100;
  if (part > 0n && bp < 1) return "<1%";
  return `${bp >= 10 ? Math.round(bp) : bp.toFixed(1).replace(/\.0$/, "")}%`;
}

/**
 * On a phone the page scrolls around the box the view lives in; if part of the
 * box is out of sight (under the numbers, or below the depth buttons), brings
 * it up under the numbers.
 */
export function revealBox(box: HTMLElement): void {
  if (window.matchMedia("(min-width: 1024px)").matches) return;
  const r = box.getBoundingClientRect();
  const top = pinnedBottom() + 8;
  const bar = document.getElementById("controls");
  const bottom =
    bar && getComputedStyle(bar).position === "fixed" ? bar.getBoundingClientRect().top : window.innerHeight;
  if (r.top < top - 1 || r.bottom > bottom + 1) window.scrollBy({ top: r.top - top, behavior: "auto" });
}

/**
 * Scrolls the view's box so that `el` sits just under the sticky sentence bar.
 * A long way off, the parts in between get their real heights only as they are
 * laid out, which moves the target; the jump is then instant and follows it
 * for a few frames. With `reveal` off the page itself stays where it is.
 */
export function scrollUnderBar(box: HTMLElement, el: HTMLElement, smooth: boolean, reveal = true): void {
  if (reveal) revealBox(box);
  const bar = box.querySelector<HTMLElement>(".sentence");
  const target = () =>
    Math.max(
      0,
      box.scrollTop +
        el.getBoundingClientRect().top -
        box.getBoundingClientRect().top -
        (bar?.offsetHeight ?? 0) -
        12,
    );
  const top = target();
  const far = Math.abs(top - box.scrollTop) > box.clientHeight * 1.5;
  box.scrollTo({ top, behavior: smooth && !far ? "smooth" : "auto" });
  if (!far) return;
  let frames = 0;
  const follow = () => {
    if (!el.isConnected || ++frames > 12) return;
    const t = target();
    if (Math.abs(t - box.scrollTop) > 2) box.scrollTop = t;
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);
}
