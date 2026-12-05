// The exact word count must equal the words in the generated text, in English too.

import { existsSync, readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseDictionary } from "../src/worker/dict.ts";
import { countWords, English } from "../src/worker/english.ts";
import { Expander } from "../src/worker/expand.ts";
import type { Token } from "../src/worker/segment.ts";
import { dictOf } from "./helpers.ts";

function materialize(ex: Expander, tokens: Token[], depth: number): string {
  let out = "";
  for (const piece of ex.streamReplace(tokens, depth)) out += piece;
  return out;
}

function streamedWords(ex: Expander, tokens: Token[], depth: number): bigint {
  let n = 0;
  for (const piece of ex.streamReplace(tokens, depth)) n += countWords(piece);
  return BigInt(n);
}

describe("English expansion on a tiny dictionary", () => {
  const en = new English(dictOf(["high\tnot low", "low\tnot high", "not\tnegation", "negation\tsaying no"]));
  const ex = new Expander(en);

  it("puts the definition in place of the word and keeps the punctuation", () => {
    expect(materialize(ex, en.segment("High!"), 1)).toBe("not low!");
    expect(materialize(ex, en.segment("High!"), 2)).toBe("negation not high!");
    expect(ex.exactLength(en.segment("High!"), 2)).toBe(3n);
  });

  it("does not count punctuation", () => {
    expect(ex.exactLength(en.segment("... high ..."), 0)).toBe(1n);
    expect(ex.exactLength(en.segment("... high ..."), 1)).toBe(2n);
  });
});

describe("dynamic programming equals the words in the materialised text (English)", () => {
  const vocab = ["go", "Go", "went", "goes", "stop", "stops", "don't", "I'm", "e-mail", "mail", "zap", "qq"];
  const glue = [" ", " ", " ", ", ", "-", " (", ") ", "; ", "'", "’", "!", "--"];
  const piece = fc.oneof(fc.constantFrom(...vocab), fc.constantFrom(...glue));
  const text = (max: number) =>
    fc.array(piece, { minLength: 1, maxLength: max }).map((a) => a.join("").replace(/[\t\n]/g, " "));
  const headwords = ["go", "stop", "don't", "I'm", "e-mail", "mail", "went", "zap"];
  const randomDict = fc
    .uniqueArray(fc.tuple(fc.constantFrom(...headwords), text(8)), {
      minLength: 1,
      maxLength: headwords.length,
      selector: ([w]) => w,
    })
    .map((pairs) =>
      dictOf(
        pairs.map(([w, d]) => {
          const body = d.trim().replace(/^=/, "");
          return `${w}\t${body === "" ? "go" : body}`;
        }),
      ),
    );

  it("on random dictionaries with inflections, case, hyphens and apostrophes", () => {
    fc.assert(
      fc.property(randomDict, text(6), fc.integer({ min: 0, max: 4 }), (dict, input, depth) => {
        const en = new English(dict);
        const ex = new Expander(en);
        const tokens = en.segment(input);
        const full = materialize(ex, tokens, depth);
        expect(ex.exactLength(tokens, depth)).toBe(BigInt(countWords(full)));
        if (depth === 0) expect(full).toBe(input);
      }),
      { numRuns: 400 },
    );
  });

  const real = new URL("../data/en/dict.tsv", import.meta.url);
  it.skipIf(!existsSync(real))("on random words from the real English dictionary, depth ≤ 4", () => {
    const dict = parseDictionary(readFileSync(real, "utf8"));
    const en = new English(dict);
    const ex = new Expander(en);
    const n = dict.words.length;
    fc.assert(
      fc.property(fc.integer({ min: 0, max: n - 1 }), fc.integer({ min: 0, max: 4 }), (id, depth) => {
        const tokens = en.segment(dict.words[id] as string);
        expect(ex.exactLength(tokens, depth)).toBe(streamedWords(ex, tokens, depth));
      }),
      { numRuns: 60 },
    );
    for (const sentence of ["I'm sorry", "Got it", "You up?", "No worries"]) {
      const tokens = en.segment(sentence);
      for (let d = 0; d <= 4; d++) expect(ex.exactLength(tokens, d)).toBe(streamedWords(ex, tokens, d));
    }
  });
});
