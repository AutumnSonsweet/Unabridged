// Share links: ?view=layers#q=我错了&d=6, plus &open=… for words opened by hand in the
// telescopic view, which is the default and needs no ?view=. Older links that
// carry view= in the hash still open the same way.

import { DEFAULT_VIEW, isView, MAX_DEPTH, MAX_INPUT, type ViewId } from "../protocol.ts";

export interface ShareState {
  q: string;
  d: number;
  view?: ViewId;
  /** Telescopic overrides (see lib/tele.ts) */
  open?: string;
}

const OPEN_TEXT = /^[0-9:~(),]{1,4000}$/;

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return null;
  }
}

/** `maxChars` caps what a link can put in the box: 30 characters for Chinese, more for English. */
export function parseHash(hash: string, maxChars = MAX_INPUT): ShareState | null {
  const body = hash.replace(/^#/, "");
  if (body === "") return null;
  let q: string | null = null;
  let d = 1;
  let view: ViewId | undefined;
  let open: string | undefined;
  for (const part of body.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq);
    const value = safeDecode(part.slice(eq + 1));
    if (value === null) continue;
    if (key === "q") q = value;
    if (key === "d" && /^\d{1,3}$/.test(value)) d = Number(value);
    if (key === "view" && isView(value)) view = value;
    if (key === "open" && OPEN_TEXT.test(value)) open = value;
  }
  if (q === null) return null;
  q = Array.from(q.trim()).slice(0, maxChars).join("").trim();
  if (q === "") return null;
  const state: ShareState = { q, d: Math.max(0, Math.min(MAX_DEPTH, d)) };
  if (view) state.view = view;
  if (open && (view === undefined || view === "tele")) state.open = open;
  return state;
}

export function buildHash(state: Omit<ShareState, "view">): string {
  let hash = `#q=${encodeURIComponent(state.q)}&d=${state.d}`;
  if (state.open && OPEN_TEXT.test(state.open)) hash += `&open=${state.open}`;
  return hash;
}

/** ?view= picks how the result is shown; anything else, including retired views, means the default. */
export function viewFromQuery(search: string): ViewId | null {
  const v = new URLSearchParams(search).get("view");
  return isView(v) ? v : null;
}

/** The page's address for a view and a hash: ?view= only when it is not the default. */
export function addressFor(pathname: string, search: string, view: ViewId, hash: string): string {
  const params = new URLSearchParams(search);
  if (view === DEFAULT_VIEW) params.delete("view");
  else params.set("view", view);
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}
