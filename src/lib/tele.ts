// Which words are open in the telescopic view, and how that travels in a link.
//
// The state is a tree over token positions. A word's state is a number k
// (open k levels deep everywhere below it; 0 is closed) or an explicit node:
// open, its definition's words at depth `rest` by default, with overrides in
// `kids` (null there means closed). The root stands for the sentence: its
// `rest` is the depth every word of the sentence starts at, so a plain
// "expand everything d levels" is just { rest: d, kids: {} }.
//
// In a link the root's rest is d, and the overrides are written as
//   1:0(3:0),4~        word 1 open with word 3 of its definition open; word 4 closed
// Shared by the page (clicks, buttons, links) and the worker (lengths, text).

export interface TeleNode {
  rest: number;
  kids: Map<number, TeleNode | null>;
}

/** Deepest level a word can be opened to; the same limit as every other view. */
export const MAX_LEVEL = 99;
/** Explicit nodes a link may carry. */
const MAX_NODES = 400;

export function teleRoot(d: number): TeleNode {
  return { rest: Math.max(0, Math.min(MAX_LEVEL, d)), kids: new Map() };
}

/** A word's state under `parent`: an explicit node, or the default spelled out; null when closed. */
export function stateOf(parent: TeleNode, i: number): TeleNode | null {
  if (parent.kids.has(i)) return parent.kids.get(i) ?? null;
  return parent.rest >= 1 ? { rest: parent.rest - 1, kids: new Map() } : null;
}

function clone(node: TeleNode): TeleNode {
  const kids = new Map<number, TeleNode | null>();
  for (const [i, k] of node.kids) kids.set(i, k === null ? null : clone(k));
  return { rest: node.rest, kids };
}

/** Drops overrides that say the same as the default. Mutates and returns `node`. */
export function normalize(node: TeleNode): TeleNode {
  for (const [i, kid] of [...node.kids]) {
    if (kid === null) {
      if (node.rest === 0) node.kids.delete(i);
      continue;
    }
    normalize(kid);
    if (node.rest >= 1 && kid.rest === node.rest - 1 && kid.kids.size === 0) node.kids.delete(i);
  }
  return node;
}

/** Opens the word at `path` if it is closed, closes it if it is open. */
export function toggleAt(root: TeleNode, path: number[]): TeleNode {
  if (path.length === 0) return root;
  const next = clone(root);
  let node = next;
  for (let j = 0; j < path.length - 1; j++) {
    const i = path[j] as number;
    const child = stateOf(node, i);
    if (child === null) return root;
    node.kids.set(i, child);
    node = child;
  }
  const last = path[path.length - 1] as number;
  node.kids.set(last, stateOf(node, last) === null ? { rest: 0, kids: new Map() } : null);
  return normalize(next);
}

/** Every word on screen that can open, opens one more level. */
export function expandAll(root: TeleNode): TeleNode {
  const grow = (node: TeleNode): TeleNode => {
    const kids = new Map<number, TeleNode | null>();
    for (const [i, kid] of node.kids) kids.set(i, kid === null ? { rest: 0, kids: new Map() } : grow(kid));
    return { rest: node.rest + 1, kids };
  };
  return normalize(grow(root));
}

/** The innermost open words close: the opposite of expandAll for a plain depth. */
export function collapseAll(root: TeleNode): TeleNode {
  const shrink = (node: TeleNode): TeleNode | null => {
    const kids = new Map<number, TeleNode | null>();
    let anyOpen = false;
    for (const [i, kid] of node.kids) {
      // A word with an open word inside it is not among the innermost; it stays open.
      if (kid !== null) anyOpen = true;
      kids.set(i, kid === null ? null : shrink(kid));
    }
    if (node.rest === 0 && !anyOpen) return null;
    return { rest: Math.max(0, node.rest - 1), kids };
  };
  const kids = new Map<number, TeleNode | null>();
  for (const [i, kid] of root.kids) kids.set(i, kid === null ? null : shrink(kid));
  return normalize({ rest: Math.max(0, root.rest - 1), kids });
}

/** How many levels deep the deepest open word goes. */
export function depthOf(root: TeleNode): number {
  const word = (node: TeleNode): number => {
    let d = node.rest;
    for (const kid of node.kids.values()) if (kid !== null) d = Math.max(d, word(kid));
    return 1 + d;
  };
  let d = root.rest;
  for (const kid of root.kids.values()) if (kid !== null) d = Math.max(d, word(kid));
  return d;
}

/** The overrides as link text; "" for a plain depth. */
export function formatOpen(node: TeleNode): string {
  return [...node.kids.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([i, kid]) => {
      if (kid === null) return `${i}~`;
      return kid.kids.size > 0 ? `${i}:${kid.rest}(${formatOpen(kid)})` : `${i}:${kid.rest}`;
    })
    .join(",");
}

/**
 * Reads link text back into a tree under a root of depth `d`. Anything that
 * does not parse gives a plain depth; positions are checked later against
 * the actual words.
 */
export function parseOpen(text: string, d: number): TeleNode {
  const root = teleRoot(d);
  if (text === "" || text.length > 4000 || !/^[0-9:~(),]+$/.test(text)) return root;
  let pos = 0;
  let nodes = 0;
  const int = (): number => {
    const m = /^\d{1,4}/.exec(text.slice(pos));
    if (!m) throw new Error("number");
    pos += m[0].length;
    return Number(m[0]);
  };
  const list = (into: TeleNode, level: number): void => {
    if (level > MAX_LEVEL) throw new Error("too deep");
    for (;;) {
      const i = int();
      if (++nodes > MAX_NODES) throw new Error("too many");
      if (text[pos] === "~") {
        pos++;
        into.kids.set(i, null);
      } else if (text[pos] === ":") {
        pos++;
        const kid: TeleNode = { rest: Math.min(MAX_LEVEL, int()), kids: new Map() };
        if (text[pos] === "(") {
          pos++;
          list(kid, level + 1);
          if (text[pos] !== ")") throw new Error(")");
          pos++;
        }
        into.kids.set(i, kid);
      } else throw new Error("entry");
      if (text[pos] !== ",") return;
      pos++;
    }
  };
  try {
    list(root, 1);
    if (pos !== text.length) return teleRoot(d);
  } catch {
    return teleRoot(d);
  }
  return normalize(root);
}

/** "1.3.0" ↔ [1, 3, 0] */
export function pathText(path: number[]): string {
  return path.join(".");
}

export function parsePath(text: string): number[] {
  return text === "" ? [] : text.split(".").map(Number);
}
