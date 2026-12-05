import { describe, expect, it } from "vitest";
import { Engine } from "../src/worker/engine.ts";
import { countWords, English, lemmaCandidates, normalise, resolveKey } from "../src/worker/english.ts";
import type { Token } from "../src/worker/segment.ts";
import { dictOf, newestLayer } from "./helpers.ts";

const dict = dictOf([
  "I\tthe speaker",
  "I'm\tcontraction of I am",
  "am\tfirst-person singular of be",
  "be\tto exist",
  "sorry\tfeeling regret",
  "regret\tsorry feeling",
  "feeling\tan emotion",
  "worry\tto feel uneasy",
  "go\tto move",
  "went\t=go",
  "use\tto employ",
  "us\tthe speaker and others",
  "stop\tto cease",
  "make\tto create",
  "run\tto move fast",
  "lie\tto rest flat",
  "big\tlarge",
  "nice\tpleasant",
  "happy\tglad",
  "tall\thigh",
  "knife\ta blade",
  "wolf\ta wild dog",
  "box\ta container",
  "cat\ta small animal",
  "e-mail\telectronic mail",
  "mail\tletters",
  "mother-in-law\tthe mother of a spouse",
  "don't\tdo not",
  "do\tto act",
  "not\tnegation",
  "John\ta name",
]);
const en = new English(dict);
const show = (tokens: Token[]) =>
  tokens.map((t) => (typeof t === "string" ? t : `[${en.surface(t)}]`)).join("");

describe("countWords", () => {
  it("counts runs of letters and digits, keeping apostrophes inside a word", () => {
    expect(countWords("I'm sorry, I don't know.")).toBe(5);
    expect(countWords("rock'n'roll")).toBe(1);
    expect(countWords("It’s 42 o'clock")).toBe(3);
  });

  it("treats hyphens, brackets and quotes as separators", () => {
    expect(countWords("well-known")).toBe(2);
    expect(countWords("go (to move [physically])")).toBe(4);
    expect(countWords("'tis the dogs' bone")).toBe(4);
    expect(countWords("  \u0001(\u0002 ... !!")).toBe(0);
  });

  it("counts letters with accents and other scripts as words", () => {
    expect(countWords("café naïve résumé")).toBe(3);
    expect(countWords("我 错了")).toBe(2);
  });
});

describe("lemmaCandidates", () => {
  const first = (w: string, known: string[]) => resolveKey(w, (k) => known.includes(k));

  it("handles plurals and third person", () => {
    expect(first("cats", ["cat"])).toBe("cat");
    expect(first("boxes", ["box"])).toBe("box");
    expect(first("worries", ["worry"])).toBe("worry");
    expect(first("knives", ["knife"])).toBe("knife");
    expect(first("wolves", ["wolf"])).toBe("wolf");
    expect(first("goes", ["go"])).toBe("go");
  });

  it("handles -ed", () => {
    expect(first("walked", ["walk"])).toBe("walk");
    expect(first("used", ["use", "us"])).toBe("use");
    expect(first("stopped", ["stop"])).toBe("stop");
    expect(first("worried", ["worry"])).toBe("worry");
    expect(first("added", ["add"])).toBe("add");
  });

  it("handles -ing", () => {
    expect(first("walking", ["walk"])).toBe("walk");
    expect(first("making", ["make"])).toBe("make");
    expect(first("running", ["run"])).toBe("run");
    expect(first("lying", ["lie"])).toBe("lie");
  });

  it("handles comparatives and superlatives", () => {
    expect(first("taller", ["tall"])).toBe("tall");
    expect(first("nicer", ["nice"])).toBe("nice");
    expect(first("bigger", ["big"])).toBe("big");
    expect(first("happiest", ["happy"])).toBe("happy");
    expect(first("tallest", ["tall"])).toBe("tall");
  });

  it("strips the possessive", () => {
    expect(first("john's", ["john"])).toBe("john");
    expect(first("cats's", ["cat"])).toBe("cat");
  });

  it("does not invent words without a vowel or shorten too far", () => {
    expect(lemmaCandidates("is")).toEqual([]);
    expect(lemmaCandidates("bus")).not.toContain("bu");
    expect(lemmaCandidates("ss")).toEqual([]);
  });

  it("normalises case and curly apostrophes", () => {
    expect(normalise("Don’t")).toBe("don't");
  });
});

describe("English segmentation", () => {
  it("keeps contractions whole and looks words up case-insensitively", () => {
    expect(show(en.segment("I'm sorry"))).toBe("[I'm] [sorry]");
    expect(show(en.segment("SORRY, I DON'T"))).toBe("[SORRY], [I] [DON'T]");
    expect(show(en.segment("I’m sorry"))).toBe("[I’m] [sorry]");
  });

  it("keeps the surface form and finds the entry through lemmatisation", () => {
    const toks = en.segment("No worries, went");
    expect(show(toks)).toBe("No [worries], [went]");
    const worries = toks[1] as number;
    expect(en.info(worries)).toMatchObject({ word: "worries", definition: "to feel uneasy", via: "worry" });
    const went = toks[3] as number;
    expect(en.info(went)).toMatchObject({ word: "went", definition: "to move", via: "go" });
  });

  it("leaves unknown words as leaves, merged with the text around them", () => {
    expect(en.segment("zxq blorf!")).toEqual(["zxq blorf!"]);
    expect(show(en.segment("sorry zxq"))).toBe("[sorry] zxq");
  });

  it("joins hyphenated entries when the dictionary has them", () => {
    expect(show(en.segment("my mother-in-law e-mails"))).toBe("my [mother-in-law] [e-mails]");
    expect(show(en.segment("big-sorry"))).toBe("[big]-[sorry]");
  });

  it("reuses one token per spelling", () => {
    const a = en.segment("Sorry sorry Sorry");
    expect(a[0]).toBe(a[4]);
    expect(a[0]).not.toBe(a[2]);
    expect(en.node(a[0] as number)).toBe(en.node(a[2] as number));
  });
});

describe("English engine", () => {
  const engine = new Engine(en);

  it("replaces every word with its definition and counts words", () => {
    const r = newestLayer(engine, "I'm sorry", 1, 1000);
    expect(r.text).toBe("contraction of I am feeling regret");
    expect(r.total).toBe(String(countWords("contraction of I am feeling regret")));
    expect(r.inputLength).toBe(2);
  });

  it("finds loops through inflected and capitalised forms", () => {
    const r = newestLayer(engine, "Sorry", 1, 100);
    expect(r.cycles.map(({ word, path }) => ({ word, path }))).toEqual([
      { word: "Sorry", path: ["sorry", "regret", "sorry"] },
    ]);
    // Each step marks the word in its definition that leads on, as it is written there.
    const steps = r.cycles[0]?.steps ?? [];
    expect(steps.map((s) => s.definition.slice(...s.mark).toLowerCase())).toEqual(["regret", "sorry"]);
  });

  it("looks up a word under an offset", () => {
    const hit = engine.lookupAt("(feeling regret)", 9);
    expect(hit).toMatchObject({ word: "regret", start: 9, end: 15 });
    expect(engine.lookup("Went")).toMatchObject({ word: "Went", via: "go" });
    expect(engine.lookup("zxq")).toBeNull();
  });

  it("stops before the first word that does not fit", () => {
    const r = newestLayer(engine, "I'm sorry", 3, 5);
    expect(r.truncated).toBe(true);
    expect(r.shown).toBe(5);
    expect(countWords(r.text)).toBe(5);
  });

  it("says so when nothing is in the dictionary", () => {
    expect(newestLayer(engine, "zxq!", 2, 100).plain).toBe(true);
    expect(newestLayer(engine, "", 2, 100).plain).toBe(true);
  });
});
