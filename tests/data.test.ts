// Checks on the shipped data files.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { zh } from "../src/ui/locale-zh.ts";
import { entryInfo } from "../src/worker/dict.ts";
import { Engine } from "../src/worker/engine.ts";
import { engineLayers, newestLayer, realDictionary, sampleLayers } from "./helpers.ts";

const read = (name: string) => readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8");

const hasControl = (s: string) => [...s].some((c) => (c.codePointAt(0) ?? 0) < 0x20);

describe("data/supplement.tsv", () => {
  const rows = read("supplement.tsv")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("#"))
    .map((l) => l.split("\t"));

  it("stays under 520 entries", () => {
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(520);
  });

  it("has one word and one definition per line, no duplicates", () => {
    const seen = new Set<string>();
    for (const row of rows) {
      expect(row).toHaveLength(2);
      const [word, def] = row as [string, string];
      expect(word.trim()).toBe(word);
      expect(def.trim().length).toBeGreaterThan(0);
      expect(seen.has(word)).toBe(false);
      seen.add(word);
    }
  });
});

describe("data/dict.tsv", () => {
  const dict = realDictionary();

  it("has tens of thousands of words", () => {
    expect(dict.words.length).toBeGreaterThan(60_000);
  });

  it("has clean definitions", () => {
    for (let id = 0; id < dict.words.length; id++) {
      const def = dict.defs[id] ?? "";
      expect(hasControl(def)).toBe(false);
      expect(def).not.toMatch(/[（）]/);
    }
  });

  it("matches the manifest", () => {
    const manifest = JSON.parse(read("manifest.json"));
    expect(manifest.source).toBe("https://kaikki.org/zhwiktionary/raw-wiktextract-data.jsonl.gz");
    expect(manifest.counts.headwords).toBe(read("dict.tsv").trimEnd().split("\n").length);
    expect(manifest.dumpSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("covers the words in the examples", () => {
    for (const w of ["我", "错", "了", "今年", "没", "干", "啥", "收到", "在", "吗"]) {
      const id = dict.index.get(w);
      expect(id, w).toBeDefined();
      expect(entryInfo(dict, id as number), w).not.toBeNull();
    }
  });
});

describe("the examples", () => {
  const engine = new Engine(realDictionary());

  for (const text of ["我错了", "今年没干啥", "收到", "在吗"]) {
    it(`${text} expands and finds its loops`, () => {
      const r = newestLayer(engine, text, 3, 50_000);
      expect(r.plain).toBe(false);
      expect(BigInt(r.total)).toBeGreaterThan(BigInt(r.inputLength));
      expect(r.sentence.some((t) => t.word)).toBe(true);
      expect(r.cycles.length).toBeGreaterThan(0);
      for (const c of r.cycles) {
        if (!c.path) continue;
        expect(c.steps).toHaveLength(c.path.length - 1);
        c.steps?.forEach((s, i) => {
          expect(s.definition.slice(...s.mark)).toBe(c.path?.[i + 1]);
        });
      }
    });
  }

  it("goes from 甜 to 糖 and back, and marks where each definition leads on", () => {
    const [c] = newestLayer(engine, "甜", 1, 1000).cycles;
    expect(c?.path).toEqual(["甜", "糖", "甜"]);
    expect(c?.steps?.map((s) => s.definition.slice(...s.mark))).toEqual(["糖", "甜"]);
  });

  it("says so when nothing is in the dictionary", () => {
    for (const text of ["", "！？。", "😀😀", "abc"]) {
      expect(newestLayer(engine, text, 3, 1000).plain).toBe(true);
    }
  });

  it("reaches depth 99 with an exact count", () => {
    const r = newestLayer(engine, "我错了", 99, 50_000);
    expect(r.total).toMatch(/^\d{40,}$/);
    expect(r.shown).toBe(50_000);
    expect(r.truncated).toBe(true);
  });

  it("finds the word under an offset", () => {
    const hit = engine.lookupAt("（不正确，和事实）", 6);
    expect(hit?.word).toBe("事实");
    expect(hit?.start).toBe(6);
    expect(hit?.end).toBe(8);
    expect(engine.lookupAt("（不正确，和事实）", 0)).toBeNull();
  });
});

describe("the sample on the first screen", () => {
  it("is what the layers view draws for 在吗 at depth 2", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const sample = sampleLayers(html);
    expect(sample).toHaveLength(3);
    expect(sample).toEqual(engineLayers(new Engine(realDictionary()), "在吗", 2, zh));
  });
});
