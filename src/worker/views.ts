// What each view needs from the expansion: the layers of replacement text and
// the telescopic text, plus the whole text either stands for, for copying and
// downloading. Lengths come from the dynamic programme in expand.ts; text is
// generated only up to each cap.

import { MAX_LEVEL, stateOf, type TeleNode } from "../lib/tele.ts";
import type { Layer, TeleItem } from "../protocol.ts";
import type { Expander } from "./expand.ts";
import type { Token } from "./segment.ts";

/** How much text each view keeps, in the language's units. */
export interface Caps {
  /** The newest layer */
  wall: number;
  /** Every layer above the newest */
  layer: number;
  tele: number;
}

/** Cuts a piece so that it measures at most `room`. */
function cut(ex: Expander, piece: string, room: number): string {
  let out = "";
  for (const ch of piece) {
    if (ex.lang.measure(out + ch) > room) break;
    out += ch;
  }
  return out;
}

/**
 * Layer 0 is the sentence; layer k is layer k−1 with every word replaced by
 * its definition. The newest layer keeps `caps.wall` units, the others
 * `caps.layer`. `starts` records where each sentence token's descendants begin,
 * so the page can tint them by origin.
 */
export function layers(
  ex: Expander,
  tokens: Token[],
  depth: number,
  caps: Caps,
): { layers: Layer[]; shares: bigint[]; total: bigint } {
  const { byLayer, byToken } = ex.lengths(tokens, depth, true);
  const out: Layer[] = [];
  for (let k = 0; k <= depth; k++) {
    const cap = k === depth ? caps.wall : caps.layer;
    const parts: string[] = [];
    const starts: number[] = [];
    let at = 0;
    let shown = 0;
    let truncated = false;
    for (const t of tokens) {
      if (truncated) {
        starts.push(-1);
        continue;
      }
      starts.push(at);
      for (const piece of ex.streamReplace([t], k)) {
        const len = ex.lang.measure(piece);
        if (shown + len > cap) {
          const part = cut(ex, piece, cap - shown);
          parts.push(part);
          shown += ex.lang.measure(part);
          at += part.length;
          truncated = true;
          break;
        }
        parts.push(piece);
        shown += len;
        at += piece.length;
      }
    }
    const total = byLayer[k] as bigint;
    out.push({ depth: k, total: total.toString(), text: parts.join(""), shown, truncated, starts });
  }
  return { layers: out, shares: byToken, total: byLayer[depth] as bigint };
}

/**
 * Drops overrides that point at nothing: positions past the end, leaves,
 * words without a definition, levels past the limit. Mutates `node`.
 */
export function checkTele(ex: Expander, toks: Token[], node: TeleNode, level: number): void {
  node.rest = Math.max(0, Math.min(node.rest, MAX_LEVEL - level));
  for (const [i, kid] of [...node.kids]) {
    const t = toks[i];
    if (typeof t !== "number" || !ex.hasDefinition(t) || level >= MAX_LEVEL) {
      node.kids.delete(i);
      continue;
    }
    if (kid !== null) checkTele(ex, ex.definitionTokens(t), kid, level + 1);
  }
}

/** Exact length of the telescopic text for a state. */
export function teleLength(ex: Expander, toks: Token[], node: TeleNode): bigint {
  let sum = 0n;
  const plain: Token[] = [];
  toks.forEach((t, i) => {
    if (!node.kids.has(i)) plain.push(t);
    else if (typeof t === "string") sum += BigInt(ex.lang.measure(t));
    else {
      const kid = node.kids.get(i) ?? null;
      sum +=
        kid === null || !ex.hasDefinition(t)
          ? BigInt(ex.lengthOfWord(t))
          : teleLength(ex, ex.definitionTokens(t), kid);
    }
  });
  return sum + ex.exactLength(plain, node.rest);
}

/** The telescopic text for a state, up to `cap` units. */
export function tele(
  ex: Expander,
  tokens: Token[],
  root: TeleNode,
  cap: number,
): { items: TeleItem[]; shown: number; truncated: boolean; total: bigint } {
  const items: TeleItem[] = [];
  let shown = 0;
  let truncated = false;
  const leaf = (s: string): void => {
    const last = items[items.length - 1];
    if (typeof last === "string" && last !== "") items[items.length - 1] = last + s;
    else items.push(s);
  };

  const walk = (toks: Token[], node: TeleNode, path: string, level: number): void => {
    for (let i = 0; i < toks.length && !truncated; i++) {
      const t = toks[i] as Token;
      const p = path === "" ? String(i) : `${path}.${i}`;
      if (typeof t === "string") {
        const len = ex.lang.measure(t);
        if (shown + len > cap) {
          leaf(cut(ex, t, cap - shown));
          shown = cap;
          truncated = true;
          return;
        }
        leaf(t);
        shown += len;
        continue;
      }
      const can = ex.hasDefinition(t) && level < MAX_LEVEL;
      const state = can ? stateOf(node, i) : null;
      if (state !== null) {
        items.push({ o: ex.lang.surface(t), p, s: ex.isSupplement(t), l: level + 1 });
        walk(ex.definitionTokens(t), state, p, level + 1);
        items.push(0);
        continue;
      }
      const len = ex.lengthOfWord(t);
      if (shown + len > cap) {
        truncated = true;
        return;
      }
      items.push({ w: ex.lang.surface(t), p, x: can });
      shown += len;
    }
  };
  walk(tokens, root, "", 0);
  return { items, shown, truncated, total: teleLength(ex, tokens, root) };
}

/**
 * The telescopic text for a state, all of it, as a stream of pieces. Words
 * without an override read like the replacement text `rest` levels down, so
 * runs of them stream straight from the expander.
 */
export function* teleStream(ex: Expander, toks: Token[], node: TeleNode): Generator<string, void, undefined> {
  let plain: Token[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i] as Token;
    if (!node.kids.has(i)) {
      plain.push(t);
      continue;
    }
    if (plain.length > 0) {
      yield* ex.streamReplace(plain, node.rest);
      plain = [];
    }
    const kid = node.kids.get(i) ?? null;
    if (typeof t === "string") yield t;
    else if (kid === null || !ex.hasDefinition(t)) yield ex.lang.surface(t);
    else yield* teleStream(ex, ex.definitionTokens(t), kid);
  }
  if (plain.length > 0) yield* ex.streamReplace(plain, node.rest);
}

/** What copying or downloading takes: the text up to `cap` units, and how much is left. */
export interface WholeText {
  text: string;
  included: number;
  total: bigint;
  omitted: bigint;
}

/**
 * The whole text of a view, up to `cap` units: the telescopic text for the
 * state `root`, or the newest layer at `depth`.
 */
export function wholeText(
  ex: Expander,
  tokens: Token[],
  view: { kind: "tele"; root: TeleNode } | { kind: "layers"; depth: number },
  cap: number,
): WholeText {
  const total = view.kind === "tele" ? teleLength(ex, tokens, view.root) : ex.exactLength(tokens, view.depth);
  const pieces =
    view.kind === "tele" ? teleStream(ex, tokens, view.root) : ex.streamReplace(tokens, view.depth);
  const r = ex.collect(pieces, cap);
  return { text: r.text, included: r.shown, total, omitted: total - BigInt(r.shown) };
}
