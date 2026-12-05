import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Dictionary } from "../src/worker/dict.ts";
import { Expander, visibleLength } from "../src/worker/expand.ts";
import { segment, type Token } from "../src/worker/segment.ts";
import { dictOf, realDictionary } from "./helpers.ts";

/** Full text, no cap. */
function materialize(ex: Expander, tokens: Token[], depth: number): string {
  let out = "";
  for (const piece of ex.streamReplace(tokens, depth)) out += piece;
  return out;
}

/** Visible length of the full stream, without keeping the text. */
function streamedLength(ex: Expander, tokens: Token[], depth: number): bigint {
  let n = 0;
  for (const piece of ex.streamReplace(tokens, depth)) n += visibleLength(piece);
  return BigInt(n);
}

/** Straightforward memoised recursion, the definition of R(w, d). */
function naiveLength(ex: Expander, dict: Dictionary, tokens: Token[], depth: number): bigint {
  const memo = new Map<string, bigint>();
  const R = (t: Token, d: number): bigint => {
    if (typeof t === "string") return BigInt(visibleLength(t));
    if (d === 0 || !ex.hasDefinition(t)) return BigInt(visibleLength(dict.words[t] ?? ""));
    const key = `${t}:${d}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let sum = 0n;
    for (const c of ex.definitionTokens(t)) sum += R(c, d - 1);
    memo.set(key, sum);
    return sum;
  };
  return tokens.reduce((acc, t) => acc + R(t, depth), 0n);
}

describe("visibleLength", () => {
  it("counts code points and skips whitespace", () => {
    expect(visibleLength("我错了")).toBe(3);
    expect(visibleLength("a b\tc\n")).toBe(3);
    expect(visibleLength("𠀀😀")).toBe(2);
    expect(visibleLength("（）")).toBe(2);
    expect(visibleLength("　")).toBe(0);
  });
});

describe("Expander on a tiny dictionary", () => {
  const dict = dictOf(["高\t不低", "低\t不高", "不\t否定", "否定\t说不", "我\t自己", "自己\t我"]);
  const ex = new Expander(dict);
  const tok = (s: string) => segment(s, dict);

  it("depth 0 is the input itself", () => {
    expect(materialize(ex, tok("我高"), 0)).toBe("我高");
    expect(ex.exactLength(tok("我高"), 0)).toBe(2n);
  });

  it("replaces each word by its definition, one layer", () => {
    expect(materialize(ex, tok("高"), 1)).toBe("不低");
    expect(ex.exactLength(tok("高"), 1)).toBe(2n);
  });

  it("replaces again at the next layer", () => {
    expect(materialize(ex, tok("高"), 2)).toBe("否定不高");
    expect(ex.exactLength(tok("高"), 2)).toBe(4n);
  });

  it("keeps unknown characters as they are at every depth", () => {
    expect(materialize(ex, tok("我！"), 2)).toBe("我！");
    expect(ex.exactLength(tok("我！"), 2)).toBe(2n);
  });

  it("gives every layer on the way when asked", () => {
    const r = ex.lengths(tok("高"), 3, true);
    expect(r.byLayer).toEqual([1n, 2n, 4n, 6n]);
    expect(r.total).toBe(6n);
  });

  it("stops at the cap and says so", () => {
    const r = ex.collect(ex.streamReplace(tok("高"), 6), 3);
    expect(r).toMatchObject({ truncated: true, shown: 3 });
    expect(visibleLength(r.text)).toBe(3);
    const full = ex.collect(ex.streamReplace(tok("高"), 1), 100);
    expect(full).toEqual({ text: "不低", shown: 2, truncated: false });
  });

  it("handles depth 99 on a cycle without blowing up", () => {
    const n = ex.exactLength(tok("高"), 99);
    expect(n).toBeGreaterThan(1_000n);
    expect(n).toBe(naiveLength(ex, dict, tok("高"), 99));
  });
});

describe("dynamic programming equals the materialised text", () => {
  // Random dictionaries over a small alphabet: lots of cycles, self-references,
  // unknown characters and repeated words.
  const alphabet = ["甲", "乙", "丙", "丁", "戊", "己", "，", "a", " "];
  const word = fc
    .array(fc.constantFrom("甲", "乙", "丙", "丁", "戊", "己"), { minLength: 1, maxLength: 2 })
    .map((a) => a.join(""));
  const definition = fc
    .array(fc.constantFrom(...alphabet), { minLength: 1, maxLength: 7 })
    .map((a) => a.join(""));
  const randomDict = fc
    .uniqueArray(fc.tuple(word, definition), { minLength: 1, maxLength: 10, selector: ([w]) => w })
    .map((pairs) => dictOf(pairs.map(([w, d]) => `${w}\t${d.trim() === "" ? "甲" : d}`)));

  it("on random dictionaries", () => {
    fc.assert(
      fc.property(
        randomDict,
        fc.array(fc.constantFrom(...alphabet), { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 4 }),
        (dict, input, depth) => {
          const ex = new Expander(dict);
          const tokens = segment(input.join(""), dict);
          const dp = ex.exactLength(tokens, depth);
          expect(dp).toBe(BigInt(visibleLength(materialize(ex, tokens, depth))));
          expect(dp).toBe(naiveLength(ex, dict, tokens, depth));
        },
      ),
      { numRuns: 300 },
    );
  });

  it("on random words from the real dictionary, depth ≤ 4", () => {
    const dict = realDictionary();
    const ex = new Expander(dict);
    const n = dict.words.length;
    fc.assert(
      fc.property(fc.integer({ min: 0, max: n - 1 }), fc.integer({ min: 0, max: 4 }), (id, depth) => {
        const tokens: Token[] = [id];
        expect(ex.exactLength(tokens, depth)).toBe(streamedLength(ex, tokens, depth));
      }),
      { numRuns: 60 },
    );
  });

  it("on the examples, depth ≤ 4", () => {
    const dict = realDictionary();
    const ex = new Expander(dict);
    for (const text of ["我错了", "今年没干啥", "收到", "在吗"]) {
      const tokens = segment(text, dict);
      for (let d = 0; d <= 4; d++) {
        expect(ex.exactLength(tokens, d)).toBe(streamedLength(ex, tokens, d));
      }
    }
  });

  it("matches the naive recursion at depth 40 on the real dictionary", () => {
    const dict = realDictionary();
    const ex = new Expander(dict);
    const tokens = segment("我错了", dict);
    expect(ex.exactLength(tokens, 40)).toBe(naiveLength(ex, dict, tokens, 40));
  });
});
