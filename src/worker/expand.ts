// Expansion, exact length by dynamic programming, and streamed text.
//
// Every word with a definition gives way to it, layer after layer:
//   R(w, 0) = |w|;   R(w, d) = Σ R(t, d−1) over the tokens t of w's definition
// Leaves (punctuation, spaces, words without a definition) stay as they are.
// |x| is the language's measure: characters for Chinese, words for English.

import { chinese, visibleLength } from "./chinese.ts";
import type { Dictionary } from "./dict.ts";
import type { Lang } from "./lang.ts";
import type { Token } from "./segment.ts";

export { visibleLength };

interface Compiled {
  /** leaves + children that have no definition */
  constant: number;
  /** children with a definition, deduplicated */
  kids: Int32Array;
  /** how many times each kid appears */
  mult: Int32Array;
}

function isLang(x: Lang | Dictionary): x is Lang {
  return typeof (x as Lang).segment === "function";
}

export class Expander {
  readonly lang: Lang;
  readonly dict: Dictionary;
  private readonly segCache = new Map<number, Token[]>();
  private readonly compiled = new Map<number, Compiled>();
  private readonly wordLen = new Map<number, number>();
  private readonly canon = new Map<number, number>();
  private readonly firstOf = new Map<number, number>();
  /** id → position in the current call, valid where stamp[id] is the call number. */
  private slot = new Int32Array(0);
  private stamp = new Int32Array(0);
  private call = 0;

  /** A bare dictionary means Chinese, as before there was a choice. */
  constructor(lang: Lang | Dictionary) {
    this.lang = isLang(lang) ? lang : chinese(lang);
    this.dict = this.lang.dict;
  }

  lengthOfWord(id: number): number {
    let n = this.wordLen.get(id);
    if (n === undefined) {
      n = this.lang.measure(this.lang.surface(id));
      this.wordLen.set(id, n);
    }
    return n;
  }

  /** Tokens of a dictionary entry's own definition, segmented once. */
  entryTokens(owner: number): Token[] {
    let toks = this.segCache.get(owner);
    if (!toks) {
      toks = this.lang.segment(this.dict.defs[owner] ?? "");
      this.segCache.set(owner, toks);
    }
    return toks;
  }

  /** Tokens of the definition a word token uses (borrowed through aliases). */
  definitionTokens(id: number): Token[] {
    const owner = this.lang.owner(id);
    return owner < 0 ? [] : this.entryTokens(owner);
  }

  hasDefinition(id: number): boolean {
    return this.lang.owner(id) >= 0;
  }

  /** The definition a word token uses was written for this project. */
  isSupplement(id: number): boolean {
    const owner = this.lang.owner(id);
    return owner >= 0 && this.dict.supplement[owner] === 1;
  }

  /**
   * One id for every spelling that expands the same way: "is" and "be" share a
   * definition and are one word long, so L("is", d) = L("be", d) at every depth.
   */
  private canonical(id: number): number {
    let c = this.canon.get(id);
    if (c === undefined) {
      const key = this.lang.owner(id) * 64 + Math.min(63, this.lengthOfWord(id));
      c = this.firstOf.get(key);
      if (c === undefined) {
        c = id;
        this.firstOf.set(key, id);
      }
      this.canon.set(id, c);
    }
    return c;
  }

  private compile(id: number): Compiled {
    let c = this.compiled.get(id);
    if (c) return c;
    let constant = 0;
    const counts = new Map<number, number>();
    for (const t of this.definitionTokens(id)) {
      if (typeof t === "string") constant += this.lang.measure(t);
      else if (this.hasDefinition(t)) {
        const k = this.canonical(t);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      } else constant += this.lengthOfWord(t);
    }
    const kids = new Int32Array(counts.size);
    const mult = new Int32Array(counts.size);
    let i = 0;
    for (const [k, m] of counts) {
      kids[i] = k;
      mult[i] = m;
      i++;
    }
    c = { constant, kids, mult };
    this.compiled.set(id, c);
    return c;
  }

  private grow(id: number): void {
    const n = Math.max(id + 1, this.stamp.length * 2, 1024);
    const stamp = new Int32Array(n);
    stamp.set(this.stamp);
    const slot = new Int32Array(n);
    slot.set(this.slot);
    this.stamp = stamp;
    this.slot = slot;
  }

  /** Exact length of the expansion of a token list to `depth` levels. */
  exactLength(tokens: Token[], depth: number): bigint {
    return this.lengths(tokens, depth).total;
  }

  /**
   * Exact lengths for a token list at `depth`: the total, the total after
   * every level from 0 to `depth` on the way (when `layers` is set), and each
   * token's own part at `depth`.
   *
   * Works level by level over the words reachable from the input, keeping
   * numbers as limbs in Float64Arrays. The limb base is as large as it can be
   * (up to 2⁴⁰) while a row of products and sums stays below 2⁵³ before carries
   * are normalised, so every step is exact.
   */
  lengths(
    tokens: Token[],
    depth: number,
    layers = false,
  ): { total: bigint; byLayer: bigint[]; byToken: bigint[] } {
    let base = 0;
    const roots = new Map<number, number>();
    const own: number[] = [];
    for (const t of tokens) {
      if (typeof t === "string") {
        const n = this.lang.measure(t);
        base += n;
        own.push(n);
      } else if (depth === 0 || !this.hasDefinition(t)) {
        const n = this.lengthOfWord(t);
        base += n;
        own.push(n);
      } else {
        const k = this.canonical(t);
        roots.set(k, (roots.get(k) ?? 0) + 1);
        own.push(-1);
      }
    }
    if (roots.size === 0) {
      const total = BigInt(base);
      return {
        total,
        byLayer: layers ? Array.from({ length: depth + 1 }, () => total) : [],
        byToken: own.map((n) => BigInt(n)),
      };
    }

    // Breadth-first layers: order[] holds words by distance, cnt[k] = how many have distance ≤ k.
    const call = ++this.call;
    const local = {
      has: (id: number) => id < this.stamp.length && this.stamp[id] === call,
      get: (id: number) => this.slot[id] as number,
      set: (id: number, at: number) => {
        if (id >= this.stamp.length) this.grow(id);
        this.stamp[id] = call;
        this.slot[id] = at;
      },
    };
    const order: number[] = [];
    const cnt: number[] = [];
    for (const r of roots.keys()) {
      local.set(r, order.length);
      order.push(r);
    }
    // Words at distance < depth get expanded; their children may sit at distance = depth
    // and only ever need L₀ = |w|.
    let levelStart = 0;
    for (let k = 0; k < depth; k++) {
      const levelEnd = order.length;
      cnt.push(levelEnd);
      for (let i = levelStart; i < levelEnd; i++) {
        const c = this.compile(order[i] as number);
        for (let e = 0; e < c.kids.length; e++) {
          const kid = c.kids[e] as number;
          if (!local.has(kid)) {
            local.set(kid, order.length);
            order.push(kid);
          }
        }
      }
      levelStart = levelEnd;
    }
    const total = order.length;

    // Compile adjacency into local ids (CSR).
    const expanded = cnt[depth - 1] as number;
    const offs = new Int32Array(expanded + 1);
    let edges = 0;
    for (let i = 0; i < expanded; i++) {
      offs[i] = edges;
      edges += this.compile(order[i] as number).kids.length;
    }
    offs[expanded] = edges;
    const tgt = new Int32Array(edges);
    const mul = new Float64Array(edges);
    const cst = new Float64Array(expanded);
    let maxRow = 1;
    for (let i = 0; i < expanded; i++) {
      const c = this.compile(order[i] as number);
      cst[i] = c.constant;
      let row = 1;
      const o = offs[i] as number;
      for (let e = 0; e < c.kids.length; e++) {
        tgt[o + e] = local.get(c.kids[e] as number) as number;
        const m = c.mult[e] as number;
        mul[o + e] = m;
        row += m;
      }
      row += c.constant;
      if (row > maxRow) maxRow = row;
    }
    // Largest base that keeps (row sum + 1) × base below 2⁵³.
    const bits = Math.min(40, 52 - Math.ceil(Math.log2(maxRow + 2)));
    const BASE = 2 ** bits;
    const BASE_BITS = BigInt(bits);

    // Layer 0: every word is just itself.
    let K = 1;
    let prev = new Float64Array(total);
    for (let i = 0; i < total; i++) prev[i] = this.lengthOfWord(order[i] as number);
    let prevCount = total;
    let acc = new Float64Array(K);
    // Two buffers, swapped each layer, so deep walls do not churn the garbage collector.
    let spare = new Float64Array(total);

    const valueAt = (i: number): bigint => {
      let v = 0n;
      for (let k = K - 1; k >= 0; k--) v = (v << BASE_BITS) + BigInt(prev[i * K + k] as number);
      return v;
    };
    const sumRoots = (): bigint => {
      let result = BigInt(base);
      for (const [r, m] of roots) result += valueAt(local.get(r) as number) * BigInt(m);
      return result;
    };
    const byLayer: bigint[] = [];
    if (layers) byLayer.push(sumRoots());

    for (let j = 1; j <= depth; j++) {
      const count = cnt[depth - j] as number;
      // Grow the limb count if the next layer could overflow it.
      let maxTop = 0;
      for (let i = 0; i < prevCount; i++) {
        const v = prev[i * K + K - 1] as number;
        if (v > maxTop) maxTop = v;
      }
      if ((maxTop + 1) * (maxRow + 1) >= BASE) {
        const grown = new Float64Array(prevCount * (K + 1));
        for (let i = 0; i < prevCount; i++) {
          for (let k = 0; k < K; k++) grown[i * (K + 1) + k] = prev[i * K + k] as number;
        }
        prev = grown;
        K++;
        acc = new Float64Array(K);
        spare = new Float64Array(total * K);
      }
      const cur = spare;
      for (let i = 0; i < count; i++) {
        const end = offs[i + 1] as number;
        if (K === 1) {
          let a0 = cst[i] as number;
          for (let e = offs[i] as number; e < end; e++)
            a0 += (mul[e] as number) * (prev[tgt[e] as number] as number);
          acc[0] = a0;
        } else if (K === 2) {
          let a0 = cst[i] as number;
          let a1 = 0;
          for (let e = offs[i] as number; e < end; e++) {
            const m = mul[e] as number;
            const b = (tgt[e] as number) * 2;
            a0 += m * (prev[b] as number);
            a1 += m * (prev[b + 1] as number);
          }
          acc[0] = a0;
          acc[1] = a1;
        } else {
          for (let k = 0; k < K; k++) acc[k] = 0;
          acc[0] = cst[i] as number;
          for (let e = offs[i] as number; e < end; e++) {
            const m = mul[e] as number;
            const b = (tgt[e] as number) * K;
            for (let k = 0; k < K; k++) acc[k] = (acc[k] as number) + m * (prev[b + k] as number);
          }
        }
        let carry = 0;
        const ob = i * K;
        for (let k = 0; k < K; k++) {
          const v = (acc[k] as number) + carry;
          carry = Math.floor(v / BASE);
          cur[ob + k] = v - carry * BASE;
        }
        if (carry !== 0) throw new Error("limb overflow");
      }
      spare = prev;
      prev = cur;
      prevCount = count;
      if (layers) byLayer.push(sumRoots());
    }

    const byToken = tokens.map((t, i) =>
      (own[i] as number) >= 0
        ? BigInt(own[i] as number)
        : valueAt(local.get(this.canonical(t as number)) as number),
    );
    return { total: layers ? (byLayer[depth] as bigint) : sumRoots(), byLayer, byToken };
  }

  /**
   * Streams the replacement text: every word with a definition, down to
   * `depth` levels, gives way to its definition; leaves and words at the last
   * level stay as they are.
   */
  *streamReplace(tokens: Token[], depth: number): Generator<string, void, undefined> {
    const stack: { toks: Token[]; i: number; d: number }[] = [{ toks: tokens, i: 0, d: depth }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as { toks: Token[]; i: number; d: number };
      if (top.i >= top.toks.length) {
        stack.pop();
        continue;
      }
      const t = top.toks[top.i++] as Token;
      if (typeof t === "string") yield t;
      else if (top.d > 0 && this.hasDefinition(t))
        stack.push({ toks: this.definitionTokens(t), i: 0, d: top.d - 1 });
      else yield this.lang.surface(t);
    }
  }

  /** Collects pieces of any stream until `cap` counted units. */
  collect(pieces: Iterable<string>, cap: number): { text: string; shown: number; truncated: boolean } {
    const measure = this.lang.measure;
    const parts: string[] = [];
    let shown = 0;
    for (const piece of pieces) {
      const len = measure(piece);
      if (shown + len > cap) {
        // Cut the last piece by code points so the total lands on the cap exactly;
        // in English that stops just before the first word that does not fit.
        const room = cap - shown;
        let out = "";
        for (const ch of piece) {
          if (measure(out + ch) > room) break;
          out += ch;
        }
        parts.push(out);
        shown += measure(out);
        return { text: parts.join(""), shown, truncated: true };
      }
      parts.push(piece);
      shown += len;
    }
    return { text: parts.join(""), shown, truncated: false };
  }
}
