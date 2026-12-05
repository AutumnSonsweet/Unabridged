// Bidirectional maximum matching. Words come from the dictionary; anything else
// (punctuation, Latin letters, digits, emoji) becomes a leaf token kept as-is.

import type { Dictionary } from "./dict.ts";

/** A dictionary word id, or a leaf string. */
export type Token = number | string;

type Lexicon = Pick<Dictionary, "index" | "maxFwd" | "maxBwd">;

function isHighSurrogate(c: number): boolean {
  return c >= 0xd800 && c <= 0xdbff;
}
function isLowSurrogate(c: number): boolean {
  return c >= 0xdc00 && c <= 0xdfff;
}

/** Pushes a leaf, merging it with a preceding leaf. */
function pushLeaf(out: Token[], s: string): void {
  const last = out.length - 1;
  const prev = out[last];
  if (typeof prev === "string") out[last] = prev + s;
  else out.push(s);
}

export function forwardMaxMatch(text: string, lex: Lexicon): Token[] {
  const out: Token[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    const max = Math.min(lex.maxFwd.get(c) ?? 0, n - i);
    let matched = -1;
    let len = max;
    for (; len >= 1; len--) {
      const id = lex.index.get(text.slice(i, i + len));
      if (id !== undefined) {
        matched = id;
        break;
      }
    }
    if (matched >= 0) {
      out.push(matched);
      i += len;
    } else {
      const step = isHighSurrogate(c) && i + 1 < n && isLowSurrogate(text.charCodeAt(i + 1)) ? 2 : 1;
      pushLeaf(out, text.slice(i, i + step));
      i += step;
    }
  }
  return out;
}

export function backwardMaxMatch(text: string, lex: Lexicon): Token[] {
  const rev: Token[] = [];
  let j = text.length;
  while (j > 0) {
    const c = text.charCodeAt(j - 1);
    const max = Math.min(lex.maxBwd.get(c) ?? 0, j);
    let matched = -1;
    let len = max;
    for (; len >= 1; len--) {
      const id = lex.index.get(text.slice(j - len, j));
      if (id !== undefined) {
        matched = id;
        break;
      }
    }
    if (matched >= 0) {
      rev.push(matched);
      j -= len;
    } else {
      const step = isLowSurrogate(c) && j - 2 >= 0 && isHighSurrogate(text.charCodeAt(j - 2)) ? 2 : 1;
      const s = text.slice(j - step, j);
      const last = rev.length - 1;
      const prev = rev[last];
      if (typeof prev === "string") rev[last] = s + prev;
      else rev.push(s);
      j -= step;
    }
  }
  return rev.reverse();
}

/** Tokens and single characters, counting every unknown character as its own token. */
function score(tokens: Token[], dict: Dictionary): [number, number] {
  let count = 0;
  let singles = 0;
  for (const t of tokens) {
    if (typeof t === "string") {
      let chars = 0;
      for (let i = 0; i < t.length; i++) {
        const c = t.charCodeAt(i);
        if (c < 0xdc00 || c > 0xdfff) chars++;
      }
      count += chars;
      singles += chars;
    } else {
      count++;
      const w = dict.words[t] ?? "";
      if (w.length === 1 || (w.length === 2 && isHighSurrogate(w.charCodeAt(0)))) singles++;
    }
  }
  return [count, singles];
}

/**
 * Runs both directions and keeps the result with fewer tokens.
 * Ties go to fewer single characters, then to the backward result,
 * which is right more often for Chinese.
 */
export function segment(text: string, dict: Dictionary): Token[] {
  if (text === "") return [];
  const f = forwardMaxMatch(text, dict);
  const b = backwardMaxMatch(text, dict);
  const [fc, fs] = score(f, dict);
  const [bc, bs] = score(b, dict);
  if (fc !== bc) return fc < bc ? f : b;
  return fs < bs ? f : b;
}
