// Where a word's dictionary entry shows up, without ever covering the text.
//
// Desktop (from 1024px): a panel docked at the bottom of the left rail. The
// rail above it simply gets shorter; nothing floats over the wall. It also
// holds the share image there.
//
// Phone: a bottom sheet. It keeps the tapped word in view above itself,
// closes on a tap elsewhere, on Esc and on the back gesture, and never locks
// the page: the page scrolls as usual while it is open.

import type { EntryView } from "../protocol.ts";
import { $, pinnedBottom, placeToast, reducedMotion } from "./dom.ts";
import type { Locale } from "./locale.ts";

const DESKTOP = "(min-width: 1024px)";

/** Where the reader's eye is: the element they clicked, or a range of text inside one. */
export interface Anchor {
  el: HTMLElement | null;
  rect(): DOMRect | null;
}

export class Dock {
  private readonly locale: Locale;
  private readonly el = $("dock");
  private readonly entry = $("entry");
  private readonly image = $("dock-image");
  private readonly word = $("entry-word");
  private readonly def = $("entry-def");
  private readonly meta = $("entry-meta");
  private returnFocus: HTMLElement | null = null;
  /** The phone sheet added a history entry, so the back gesture can close it. */
  private pushed = false;
  /** Called when the dock closes, for clearing the word highlight. */
  onClose: (() => void) | null = null;

  constructor(locale: Locale) {
    this.locale = locale;
    // A toast already showing moves when the entry opens, closes or changes size.
    new ResizeObserver(placeToast).observe(this.el);
    $("dock-close").addEventListener("click", () => this.hide(true));
    $("dock-image-close").addEventListener("click", () => this.hide(true));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.open && !e.defaultPrevented) {
        e.preventDefault();
        this.hide(true);
      }
    });
    window.addEventListener("popstate", () => {
      if (this.pushed) {
        this.pushed = false;
        this.hide(false);
      }
    });
    // A tap outside the sheet closes it. Taps on words are left to their own
    // handlers, which show the next entry in its place.
    document.addEventListener(
      "click",
      (e) => {
        if (!this.open || this.docked) return;
        const t = e.target as Element | null;
        if (!t || this.el.contains(t) || t.closest("#wall, #sentence, #cycles")) return;
        this.hide(false);
      },
      true,
    );
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  /** True on desktop, where the panel sits in the rail rather than over the page. */
  get docked(): boolean {
    return window.matchMedia(DESKTOP).matches;
  }

  contains(node: Node | null): boolean {
    return node !== null && this.el.contains(node);
  }

  showEntry(entry: EntryView, anchor: Anchor | null): void {
    const { t } = this.locale;
    this.word.textContent = entry.word;
    this.def.textContent = entry.definition;
    this.meta.replaceChildren();
    if (entry.via) {
      const via = document.createElement("span");
      via.className = "via";
      via.textContent = t.via(entry.via);
      this.meta.append(via, " ");
    }
    if (entry.supplement) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = t.supplementBadge;
      this.meta.append(badge, t.supplementNote, " ", this.link(entry.page, t.supplementLink));
    } else {
      this.meta.append(this.link(entry.page, t.wikiLabel(entry.page)));
    }
    this.el.setAttribute("aria-label", t.entryLabel);
    this.entry.hidden = false;
    this.image.hidden = true;
    this.reveal(anchor);
  }

  /** A word the dictionary does not have: says why it never changes. */
  showMissing(word: string, anchor: Anchor | null): void {
    this.word.textContent = word;
    this.def.textContent = this.locale.t.notFound;
    this.meta.replaceChildren();
    this.el.setAttribute("aria-label", this.locale.t.entryLabel);
    this.entry.hidden = false;
    this.image.hidden = true;
    this.reveal(anchor);
  }

  /** Desktop only: the share image, in the same place as an entry. */
  showImage(url: string, alt: string, from: HTMLElement): void {
    const img = $<HTMLImageElement>("dock-img");
    img.src = url;
    img.alt = alt;
    this.el.setAttribute("aria-label", this.locale.t.imageTitle);
    this.entry.hidden = true;
    this.image.hidden = false;
    this.reveal({ el: from, rect: () => from.getBoundingClientRect() });
    const save = $("dock-download");
    (save.hidden ? $("dock-image-close") : save).focus({ preventScroll: true });
  }

  private link(page: string, label: string): HTMLAnchorElement {
    const a = document.createElement("a");
    a.href = this.locale.wikiUrl(page);
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = label;
    return a;
  }

  private reveal(anchor: Anchor | null): void {
    const wasOpen = this.open;
    this.returnFocus = anchor?.el ?? null;
    this.el.hidden = false;
    this.el.classList.toggle("enter", !wasOpen && !reducedMotion());
    // Move a toast that is already up now, not a frame later when the resize observer runs.
    placeToast();
    if (this.docked) {
      // The rail just got shorter: keep what was clicked in it on screen.
      const rail = $("rail");
      const el = anchor?.el;
      if (el && rail.contains(el) && !$("wall-box").contains(el))
        keepInView(rail, el.getBoundingClientRect());
      return;
    }
    if (!wasOpen) {
      history.pushState({ unabridgedSheet: true }, "");
      this.pushed = true;
    }
    // Room under the page so the tapped word can always scroll up above the sheet.
    document.body.style.setProperty("--sheet-room", `${this.el.offsetHeight}px`);
    document.body.classList.add("sheet-open");
    const rect = anchor?.rect();
    if (rect) keepAbove(rect, this.el.getBoundingClientRect().top - 16, anchor?.el ?? null);
  }

  hide(restoreFocus: boolean): void {
    if (this.el.hidden) return;
    const focusInside = this.el.contains(document.activeElement);
    this.el.hidden = true;
    this.el.classList.remove("enter");
    document.body.classList.remove("sheet-open");
    placeToast();
    if (this.pushed) {
      this.pushed = false;
      backQuietly();
    }
    if ((restoreFocus || focusInside) && this.returnFocus?.isConnected) {
      this.returnFocus.focus({ preventScroll: true });
    }
    this.returnFocus = null;
    this.onClose?.();
  }
}

/** Scrolls `box` the least amount that brings `rect` fully into it. */
function keepInView(box: HTMLElement, rect: DOMRect): void {
  const view = box.getBoundingClientRect();
  if (rect.bottom > view.bottom - 8) box.scrollTop += rect.bottom - view.bottom + 8;
  else if (rect.top < view.top + 8) box.scrollTop -= view.top + 8 - rect.top;
}

/**
 * Scrolls the wall box and then the page the least that brings `rect` between
 * whatever is pinned to the top of the screen and `limit`.
 */
function keepAbove(rect: DOMRect, limit: number, el: HTMLElement | null): void {
  const top = pinnedBottom() + 8;
  let over = rect.bottom - limit;
  if (over <= 0) {
    if (rect.top >= top) return;
    // Above the sheet but under the pinned numbers, or off the top: down just far enough.
    over = rect.top - top;
  } else if (rect.top - over < top) over = rect.top - top;
  const box = document.getElementById("wall-box");
  if (box && el && box.contains(el) && over > 0) {
    const room = box.scrollHeight - box.clientHeight - box.scrollTop;
    const step = Math.min(room, over);
    box.scrollTop += step;
    over -= step;
  }
  if (over !== 0) window.scrollBy({ top: over, behavior: "instant" as ScrollBehavior });
}

/**
 * Goes back one history entry without the page reacting to it. Address
 * changes made meanwhile wait until the step back has happened, so they land
 * on the right entry. See replaceAddress.
 */
let backPending = false;
let queued: string | null = null;

function backQuietly(): void {
  backPending = true;
  history.back();
  // If nothing comes back (a browser that ignores it), do not hold addresses forever.
  window.setTimeout(flush, 600);
}

function flush(): void {
  if (!backPending) return;
  backPending = false;
  if (queued !== null) history.replaceState(history.state, "", queued);
  queued = null;
}

window.addEventListener("popstate", () => window.setTimeout(flush, 0));

/** history.replaceState that waits for a pending quiet step back. */
export function replaceAddress(url: string): void {
  if (backPending) queued = url;
  else history.replaceState(null, "", url);
}

/** True while the sheet's history entry is being undone; hash changes then are not the reader's. */
export function goingBack(): boolean {
  return backPending;
}
