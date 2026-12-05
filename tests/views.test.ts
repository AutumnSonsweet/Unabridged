// The lengths every view shows must equal the text it would show, exactly.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  collapseAll,
  depthOf,
  expandAll,
  formatOpen,
  normalize,
  parseOpen,
  type TeleNode,
  teleRoot,
  toggleAt,
} from "../src/lib/tele.ts";
import type { TeleItem } from "../src/protocol.ts";
import { Engine } from "../src/worker/engine.ts";
import { English } from "../src/worker/english.ts";
import { Expander, visibleLength } from "../src/worker/expand.ts";
import { segment, type Token } from "../src/worker/segment.ts";
import { checkTele, layers, tele, teleStream, wholeText } from "../src/worker/views.ts";
import { dictOf, realDictionary, realEnglishDictionary } from "./helpers.ts";

const UNLIMITED = Number.MAX_SAFE_INTEGER;
const caps = { wall: UNLIMITED, layer: UNLIMITED, tele: UNLIMITED };

/** The definition of R, as plain recursion over BigInt. */
function naive(ex: Expander, tokens: Token[], depth: number): bigint {
  const memo = new Map<string, bigint>();
  const measure = (s: string) => BigInt(ex.lang.measure(s));
  const L = (t: Token, d: number): bigint => {
    if (typeof t === "string") return measure(t);
    if (d === 0 || !ex.hasDefinition(t)) return BigInt(ex.lengthOfWord(t));
    const key = `${t}:${d}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let sum = 0n;
    for (const c of ex.definitionTokens(t)) sum += L(c, d - 1);
    memo.set(key, sum);
    return sum;
  };
  return tokens.reduce((acc, t) => acc + L(t, depth), 0n);
}

function replaced(ex: Expander, tokens: Token[], depth: number): string {
  let out = "";
  for (const piece of ex.streamReplace(tokens, depth)) out += piece;
  return out;
}

function teleText(items: TeleItem[]): string {
  return items.map((i) => (typeof i === "string" ? i : i === 0 ? "" : "w" in i ? i.w : "")).join("");
}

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
const input = fc.array(fc.constantFrom(...alphabet), { minLength: 1, maxLength: 5 }).map((a) => a.join(""));

describe("replacement: R(w, 0) = |w|, R(w, d) = Σ R(t, d−1)", () => {
  const dict = dictOf(["高\t不低", "低\t不高", "不\t否定", "否定\t说不", "我\t自己", "自己\t我"]);
  const ex = new Expander(dict);
  const tok = (s: string) => segment(s, dict);

  it("replaces every word and keeps leaves", () => {
    expect(replaced(ex, tok("高！"), 0)).toBe("高！");
    expect(replaced(ex, tok("高！"), 1)).toBe("不低！");
    expect(replaced(ex, tok("高！"), 2)).toBe("否定不高！");
    expect(replaced(ex, tok("高！"), 3)).toBe("说不否定不低！");
    expect(ex.exactLength(tok("高！"), 3)).toBe(7n);
  });

  it("gives every layer on the way, and each token's own part", () => {
    const r = ex.lengths(tok("我高！"), 3, true);
    expect(r.byLayer).toEqual([3n, 5n, 6n, 9n]);
    expect(r.byToken).toEqual([2n, 6n, 1n]);
    expect(r.total).toBe(9n);
  });

  it("equals the generated text on random dictionaries, at every layer", () => {
    fc.assert(
      fc.property(randomDict, input, fc.integer({ min: 0, max: 5 }), (dict, text, depth) => {
        const ex = new Expander(dict);
        const tokens = segment(text, dict);
        const r = ex.lengths(tokens, depth, true);
        expect(r.byLayer).toHaveLength(depth + 1);
        for (let k = 0; k <= depth; k++) {
          expect(r.byLayer[k]).toBe(BigInt(visibleLength(replaced(ex, tokens, k))));
        }
        expect(r.total).toBe(naive(ex, tokens, depth));
        tokens.forEach((t, i) => {
          expect(r.byToken[i]).toBe(BigInt(visibleLength(replaced(ex, [t], depth))));
        });
      }),
      { numRuns: 300 },
    );
  });

  it("matches the plain recursion at depth 60 on the real dictionary", () => {
    const dict = realDictionary();
    const ex = new Expander(dict);
    const tokens = segment("我错了", dict);
    expect(ex.exactLength(tokens, 60)).toBe(naive(ex, tokens, 60));
  });
});

describe("layers", () => {
  it("equal the generated text for the examples in both languages", () => {
    const zh = new Engine(realDictionary());
    const en = new Engine(new English(realEnglishDictionary()));
    const cases: [Engine, string][] = [
      [zh, "我错了"],
      [zh, "今年没干啥"],
      [zh, "收到"],
      [zh, "在吗"],
      [en, "I'm sorry"],
      [en, "Got it"],
      [en, "You up?"],
      [en, "No worries"],
    ];
    for (const [engine, text] of cases) {
      const ex = engine.expander;
      const tokens = engine.tokens(text);
      const r = layers(ex, tokens, 3, caps);
      r.layers.forEach((layer, k) => {
        expect(layer.truncated).toBe(false);
        expect(layer.text).toBe(replaced(ex, tokens, k));
        expect(BigInt(layer.total)).toBe(BigInt(ex.lang.measure(layer.text)));
        expect(layer.shown).toBe(ex.lang.measure(layer.text));
        // Each sentence token's part starts where the parts before it end.
        let at = 0;
        tokens.forEach((t, i) => {
          expect(layer.starts[i]).toBe(at);
          at += replaced(ex, [t], k).length;
        });
      });
      expect(r.shares.reduce((a, b) => a + b, 0n)).toBe(r.total);
    }
  });

  it("stop the newest layer at the wall cap and the others at the layer cap", () => {
    const engine = new Engine(realDictionary());
    const tokens = engine.tokens("我错了");
    const r = layers(engine.expander, tokens, 5, { wall: 500, layer: 40, tele: 0 });
    const last = r.layers[5];
    expect(last?.shown).toBe(500);
    expect(last?.truncated).toBe(true);
    expect(r.layers[3]?.shown).toBe(40);
    expect(BigInt(last?.total ?? "0")).toBe(r.total);
    expect(last?.starts.slice(1)).toEqual([-1, -1]);
  });
});

describe("telescopic state", () => {
  it("toggles a word open and shut, and back to the plain depth", () => {
    let s = teleRoot(0);
    s = toggleAt(s, [1]);
    expect(formatOpen(s)).toBe("1:0");
    s = toggleAt(s, [1, 3]);
    expect(formatOpen(s)).toBe("1:0(3:0)");
    expect(depthOf(s)).toBe(2);
    s = toggleAt(s, [1]);
    expect(formatOpen(s)).toBe("");
    expect(depthOf(s)).toBe(0);
  });

  it("closing a word under a plain depth is written as an override", () => {
    const s = toggleAt(teleRoot(2), [0, 4]);
    expect(formatOpen(s)).toBe("0:1(4~)");
    expect(parseOpen("0:1(4~)", 2)).toEqual(s);
  });

  it("expands everything by one, and collapses the innermost", () => {
    const s = toggleAt(teleRoot(1), [2, 0]);
    expect(formatOpen(s)).toBe("2:0(0:0)");
    const more = expandAll(s);
    expect(more.rest).toBe(2);
    expect(formatOpen(more)).toBe("2:1(0:1)");
    expect(depthOf(more)).toBe(3);
    expect(collapseAll(more)).toEqual(s);
    expect(collapseAll(collapseAll(s))).toEqual(teleRoot(0));
    expect(expandAll(teleRoot(3))).toEqual(teleRoot(4));
  });

  it("parses what it writes and ignores anything else", () => {
    for (const text of ["", "1:0", "1:0(3:0),4:2(0~,1:0)"]) expect(formatOpen(parseOpen(text, 0))).toBe(text);
    // What the plain depth already says is dropped.
    expect(formatOpen(parseOpen("0~,2:0", 0))).toBe("2:0");
    expect(formatOpen(parseOpen("0~,2:0", 1))).toBe("0~");
    expect(normalize(parseOpen("2:0", 1))).toEqual(teleRoot(1));
    for (const bad of ["1:", "(", "1:0(", "a", "1:0)", "1;0", "9".repeat(9)]) {
      expect(parseOpen(bad, 3)).toEqual(teleRoot(3));
    }
  });

  it("random clicks always round-trip through a link", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }),
        fc.array(fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 }), { maxLength: 12 }),
        fc.array(fc.constantFrom("more", "less"), { maxLength: 3 }),
        (d, paths, steps) => {
          let s: TeleNode = teleRoot(d);
          for (const p of paths) s = toggleAt(s, p);
          for (const step of steps) s = step === "more" ? expandAll(s) : collapseAll(s);
          expect(parseOpen(formatOpen(s), s.rest)).toEqual(s);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("telescopic text", () => {
  it("counts exactly what it shows, for random clicks on random dictionaries", () => {
    fc.assert(
      fc.property(
        randomDict,
        input,
        fc.integer({ min: 0, max: 3 }),
        fc.array(fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 4 }), { maxLength: 8 }),
        (dict, text, d, paths) => {
          const ex = new Expander(dict);
          const tokens = segment(text, dict);
          let s = teleRoot(d);
          for (const p of paths) s = toggleAt(s, p);
          checkTele(ex, tokens, s, 0);
          const r = tele(ex, tokens, s, UNLIMITED);
          expect(r.truncated).toBe(false);
          expect(r.total).toBe(BigInt(visibleLength(teleText(r.items))));
          expect(r.shown).toBe(visibleLength(teleText(r.items)));
          // Opening and closing always pair up.
          let open = 0;
          for (const i of r.items) {
            if (i === 0) open--;
            else if (typeof i === "object" && "o" in i) open++;
            expect(open).toBeGreaterThanOrEqual(0);
          }
          expect(open).toBe(0);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("a plain depth reads the same as the newest layer", () => {
    const engine = new Engine(realDictionary());
    const ex = engine.expander;
    const tokens = engine.tokens("今年没干啥");
    for (let d = 0; d <= 3; d++) {
      const r = tele(ex, tokens, teleRoot(d), UNLIMITED);
      expect(teleText(r.items)).toBe(replaced(ex, tokens, d));
      expect(r.total).toBe(ex.exactLength(tokens, d));
    }
  });

  it("drops overrides that point at nothing", () => {
    const engine = new Engine(realDictionary());
    const tokens = engine.tokens("我错了！");
    const s = parseOpen("1:0,3:0,9:0", 0);
    checkTele(engine.expander, tokens, s, 0);
    expect(formatOpen(s)).toBe("1:0");
  });

  it("is what the engine sends, with the state it checked", () => {
    const engine = new Engine(realDictionary());
    const r = engine.expand(1, { text: "我错了", depth: 1, view: "tele", open: "1:0(1:0),7:0" }, 50_000);
    if (r.payload.view !== "tele") throw new Error("tele");
    expect(r.payload.open).toBe("1:0(1:0)");
    expect(r.payload.depth).toBe(2);
    expect(BigInt(r.total)).toBe(BigInt(visibleLength(teleText(r.payload.items))));
  });
});

describe("the whole text, for copying and downloading", () => {
  it("is exactly the telescopic text, for random clicks on random dictionaries", () => {
    fc.assert(
      fc.property(
        randomDict,
        input,
        fc.integer({ min: 0, max: 3 }),
        fc.array(fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 4 }), { maxLength: 8 }),
        (dict, text, d, paths) => {
          const ex = new Expander(dict);
          const tokens = segment(text, dict);
          let s = teleRoot(d);
          for (const p of paths) s = toggleAt(s, p);
          checkTele(ex, tokens, s, 0);
          const shown = tele(ex, tokens, s, UNLIMITED);
          const whole = wholeText(ex, tokens, { kind: "tele", root: s }, UNLIMITED);
          expect(whole.text).toBe(teleText(shown.items));
          expect(whole.total).toBe(shown.total);
          expect(whole.included).toBe(visibleLength(whole.text));
          expect(whole.omitted).toBe(0n);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("is exactly the newest layer, in both languages", () => {
    const zh = new Engine(realDictionary());
    const en = new Engine(new English(realEnglishDictionary()));
    const cases: [Engine, string][] = [
      [zh, "我错了"],
      [zh, "在吗"],
      [en, "I'm sorry"],
      [en, "No worries"],
    ];
    for (const [engine, text] of cases) {
      const ex = engine.expander;
      const tokens = engine.tokens(text);
      for (let d = 0; d <= 3; d++) {
        const whole = wholeText(ex, tokens, { kind: "layers", depth: d }, UNLIMITED);
        expect(whole.text).toBe(replaced(ex, tokens, d));
        expect(whole.total).toBe(ex.exactLength(tokens, d));
        expect(BigInt(whole.included)).toBe(whole.total);
        expect(whole.omitted).toBe(0n);
      }
    }
  });

  it("goes on past what the page renders", () => {
    const engine = new Engine(realDictionary());
    const tokens = engine.tokens("我错了");
    const shown = layers(engine.expander, tokens, 4, { wall: 1000, layer: 100, tele: 1000 });
    const whole = wholeText(engine.expander, tokens, { kind: "layers", depth: 4 }, UNLIMITED);
    const newest = shown.layers[4];
    expect(newest?.truncated).toBe(true);
    expect(whole.text.startsWith(newest?.text ?? "?")).toBe(true);
    expect(whole.included).toBeGreaterThan(newest?.shown ?? 0);
  });

  it("stops at the cap, exactly, and says how much is left", () => {
    const zh = new Engine(realDictionary());
    const tokens = zh.tokens("今年没干啥");
    const full = wholeText(zh.expander, tokens, { kind: "layers", depth: 3 }, UNLIMITED);
    expect(full.total).toBeGreaterThan(600n);
    for (const cap of [0, 1, 7, 100, 600]) {
      const r = wholeText(zh.expander, tokens, { kind: "layers", depth: 3 }, cap);
      expect(r.included).toBe(cap);
      expect(visibleLength(r.text)).toBe(cap);
      expect(full.text.startsWith(r.text)).toBe(true);
      expect(r.total).toBe(full.total);
      expect(r.omitted).toBe(full.total - BigInt(cap));
    }
    const en = new Engine(new English(realEnglishDictionary()));
    const enTokens = en.tokens("No worries");
    const r = wholeText(en.expander, enTokens, { kind: "tele", root: teleRoot(3) }, 50);
    expect(r.included).toBe(50);
    expect(en.expander.lang.measure(r.text)).toBe(50);
    expect(r.omitted).toBe(r.total - 50n);
  });

  it("reads the telescopic state as a stream that matches the plain layers when nothing is opened by hand", () => {
    const engine = new Engine(realDictionary());
    const ex = engine.expander;
    const tokens = engine.tokens("收到");
    for (let d = 0; d <= 3; d++) {
      expect([...teleStream(ex, tokens, teleRoot(d))].join("")).toBe(replaced(ex, tokens, d));
    }
  });

  it("refuses to build a text longer than the limit, and builds it otherwise", () => {
    const engine = new Engine(realDictionary());
    const ask = { text: "我错了", depth: 6, view: "layers" as const };
    const total = engine.expander.exactLength(engine.tokens("我错了"), 6);
    const refused = engine.text(ask, 10, Number(total) - 1);
    expect(refused).toEqual({ tooLong: true, total });
    const built = engine.text(ask, 10, Number(total));
    expect(built).toMatchObject({ tooLong: false, included: 10, total, omitted: total - 10n });
    const tele = engine.text({ text: "我错了", depth: 1, view: "tele", open: "1:0(1:0)" }, UNLIMITED);
    if (tele.tooLong) throw new Error("tele");
    const r = engine.expand(1, { text: "我错了", depth: 1, view: "tele", open: "1:0(1:0)" }, 50_000);
    if (r.payload.view !== "tele") throw new Error("tele");
    expect(tele.text).toBe(teleText(r.payload.items));
  });
});
