// Small DOM helpers.

/** WeChat's own browser: links with `download` do nothing there, long-pressing an image works. */
export const inWeChat = (): boolean => /MicroMessenger/i.test(navigator.userAgent);

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing`);
  return el as T;
}

let toastTimer = 0;
let toastWatch: AbortController | null = null;

export interface ToastAction {
  label: string;
  run(): void;
}

/** A short message at the bottom of the screen; with an action, a button in it and longer to read. */
export function toast(message: string, action?: ToastAction): void {
  const el = $("toast");
  const text = document.createElement("span");
  text.textContent = message;
  el.replaceChildren(text);
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast-action";
    b.textContent = action.label;
    b.addEventListener("click", () => {
      el.classList.remove("show");
      toastWatch?.abort();
      toastWatch = null;
      action.run();
    });
    el.append(b);
  }
  el.classList.toggle("has-action", action !== undefined);
  placeToast();
  el.classList.add("show");
  window.clearTimeout(toastTimer);
  toastWatch?.abort();
  toastWatch = null;
  const hide = () => {
    el.classList.remove("show");
    toastWatch?.abort();
    toastWatch = null;
  };
  toastTimer = window.setTimeout(hide, action ? 8000 : 2600);
  if (!action) return;
  // A toast that takes clicks stays a while; it makes way for whatever gets focus under it, and Esc puts it away.
  toastWatch = new AbortController();
  const { signal } = toastWatch;
  document.addEventListener(
    "focusin",
    (e) => {
      const target = e.target as HTMLElement;
      if (el.contains(target)) return;
      const a = el.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) hide();
    },
    { signal },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") hide();
    },
    { signal },
  );
}

/** Keeps the toast above the word's entry while that is open, rather than on top of it. */
export function placeToast(): void {
  const el = document.getElementById("toast");
  const dock = document.getElementById("dock");
  if (!el) return;
  if (dock && !dock.hidden)
    el.style.bottom = `${window.innerHeight - dock.getBoundingClientRect().top + 12}px`;
  else el.style.removeProperty("bottom");
}

/**
 * How far down the numbers pinned to the top of a phone screen reach once they
 * stick: where text has to stay below. Measured from where they will be, not
 * where they are, since before they stick they scroll along with the page.
 */
export function pinnedBottom(): number {
  const stats = document.getElementById("stats");
  if (!stats || stats.hidden) return 0;
  const cs = getComputedStyle(stats);
  if (cs.position !== "sticky" && cs.position !== "fixed") return 0;
  return (Number.parseFloat(cs.top) || 0) + stats.getBoundingClientRect().height;
}

export function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Copies text that is still being put together. Where the browser allows it,
 * the clipboard is claimed right away with the text to follow, so Safari keeps
 * the permission the click gave; elsewhere the text is awaited and copied.
 * Resolves to "skipped" when `text` gives null (nothing to copy).
 */
export async function copyLater(text: Promise<string | null>): Promise<"copied" | "skipped" | "failed"> {
  const Item = (globalThis as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  const clip = navigator.clipboard;
  if (
    Item &&
    clip?.write &&
    window.isSecureContext &&
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
  ) {
    let skipped = false;
    const blob = text.then((s) => {
      if (s === null) {
        skipped = true;
        throw new Error("nothing to copy");
      }
      return new Blob([s], { type: "text/plain" });
    });
    try {
      await clip.write([new Item({ "text/plain": blob })]);
      return "copied";
    } catch {
      if (skipped) return "skipped";
      const s = await text.catch(() => null);
      if (s === null) return "skipped";
      return (await copyText(s)) ? "copied" : "failed";
    }
  }
  const s = await text.catch(() => null);
  if (s === null) return "skipped";
  return (await copyText(s)) ? "copied" : "failed";
}

/** Copies text, falling back to a hidden textarea where the Clipboard API is missing. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back below
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

/** Visible characters, by code point, ignoring whitespace. */
export function countChars(s: string): number {
  let n = 0;
  for (const ch of s) if (!/\s/.test(ch)) n++;
  return n;
}
