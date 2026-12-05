import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildDictionary,
  classifySense,
  cleanGloss,
  collect,
  countEntry,
  createCollector,
  finish,
  glossText,
  isUsableHeadword,
  linkTarget,
  lowerFirst,
  posRank,
  type RawEntry,
  serialize,
  trimDefinition,
} from "../scripts/build-dict-en.mjs";
import { parseDictionary } from "../src/worker/dict.ts";
import { Engine } from "../src/worker/engine.ts";
import { English } from "../src/worker/english.ts";
import { newestLayer } from "./helpers.ts";

describe("cleanGloss", () => {
  it("drops trailing notes and the full stop", () => {
    expect(
      cleanGloss(
        "To move through space (especially to or through a place). (May be used of tangible things like people.)",
      ),
    ).toBe("To move through space");
  });

  it("drops Wiktionary's notes on which senses a gloss covers", () => {
    expect(cleanGloss("Form of a (all article senses).")).toBe("Form of a");
    expect(cleanGloss("Someone who bids (all senses), but most commonly, one who offers to pay")).toBe(
      "Someone who bids, but most commonly, one who offers to pay",
    );
    expect(cleanGloss("Not safe (various senses); dangerous.")).toBe("Not safe; dangerous");
    expect(cleanGloss("Third-person singular of ax and axe (all etymologies and senses)")).toBe(
      "Third-person singular of ax and axe",
    );
    expect(
      cleanGloss("To seem to perceive things (with one or more of one's senses) which are not there"),
    ).toBe("To seem to perceive things [with one or more of one's senses] which are not there");
  });

  it("turns the definition's own round brackets into square ones", () => {
    expect(cleanGloss("Contraction of I (pronoun) + am.")).toBe("Contraction of I [pronoun] + am");
  });

  it("cuts long definitions at a clause boundary", () => {
    const long =
      "One of the most common words, used in many ways; a word that people use all the time without thinking about it at all.";
    expect(cleanGloss(long)).toBe("One of the most common words, used in many ways");
  });

  it("cuts after a whole word when there is no boundary, and not on a dangling 'of'", () => {
    const s = "a b c d e f g h i j k l m n o p q of r s t";
    expect(trimDefinition(s, 18)).toBe("a b c d e f g h i j k l m n o p q");
  });
});

describe("glossText", () => {
  it("skips group headings for the sense under them", () => {
    expect(glossText(["Terms relating to animals.", "A mammal of the family Felidae."])).toBe(
      "A mammal of the family Felidae.",
    );
    expect(glossText(["Senses referring to quality.", "Of superior quality."])).toBe("Of superior quality.");
  });

  it("keeps an ordinary gloss", () => {
    expect(glossText(["To exist."])).toBe("To exist.");
  });
});

describe("classifySense", () => {
  it("puts archaic, obsolete, dated and rare senses last", () => {
    expect(classifySense({ glosses: ["Objective case of thou."], tags: ["archaic"] })).toMatchObject({
      kind: "def",
      tier: 2,
    });
    expect(classifySense({ glosses: ["Something."], raw_tags: ["now rare"] })).toMatchObject({ tier: 2 });
  });

  it("puts offensive and nonstandard senses after the plain ones", () => {
    expect(classifySense({ glosses: ["Something."], tags: ["nonstandard"] })).toMatchObject({ tier: 1 });
    expect(classifySense({ glosses: ["Something."] })).toMatchObject({ tier: 0 });
  });

  it("ignores a heading with nothing under it", () => {
    expect(classifySense({ glosses: ["Terms relating to animals."] })).toBeNull();
  });
});

describe("linkTarget", () => {
  it("follows inflections and alternative spellings", () => {
    expect(linkTarget({ tags: ["form-of", "past"], form_of: [{ word: "go" }] })).toBe("go");
    expect(linkTarget({ tags: ["alt-of", "alternative"], alt_of: [{ word: "colour" }] })).toBe("colour");
  });

  it("leaves abbreviations and contractions with their own text", () => {
    expect(
      linkTarget({ tags: ["abbreviation", "alt-of", "initialism"], alt_of: [{ word: "IS" }] }),
    ).toBeNull();
    expect(linkTarget({ tags: ["alt-of", "contraction"], alt_of: [{ word: "it" }] })).toBeNull();
  });

  it("does not link to phrases", () => {
    expect(linkTarget({ tags: ["alt-of"], alt_of: [{ word: "information system" }] })).toBeNull();
  });
});

describe("posRank and isUsableHeadword", () => {
  it("ranks letters below words and names in between", () => {
    expect(posRank("pron", "I")).toBe(0);
    expect(posRank("letter", "i")).toBe(2);
    expect(posRank("num", "I")).toBe(2);
    expect(posRank("name", "Paris")).toBe(1);
  });

  it("takes words, contractions and short compounds, not phrases or bare numbers", () => {
    expect(isUsableHeadword("I'm")).toBe(true);
    expect(isUsableHeadword("well-known")).toBe(true);
    expect(isUsableHeadword("information system")).toBe(false);
    expect(isUsableHeadword("100")).toBe(false);
    expect(isUsableHeadword("x".repeat(31))).toBe(false);
  });
});

describe("lowerFirst", () => {
  const entries = new Map([
    ["the", { head: "the" }],
    ["paris", { head: "Paris" }],
  ]);
  it("lower-cases a sentence-initial ordinary word", () => {
    expect(lowerFirst("The speaker or writer", entries)).toBe("the speaker or writer");
    expect(lowerFirst("All right", entries)).toBe("all right");
  });
  it("keeps names and the pronoun I", () => {
    expect(lowerFirst("Paris in spring", entries)).toBe("Paris in spring");
    expect(lowerFirst("I think so", entries)).toBe("I think so");
  });
});

describe("the whole pipeline on a fixture", () => {
  const collector = createCollector();
  const freq = new Map<string, number>();
  for (const line of readFileSync("tests/fixtures/en-sample.jsonl", "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const e = JSON.parse(line) as RawEntry;
    if (e.lang_code !== undefined && e.lang_code !== "en") continue;
    countEntry(e, freq);
    collect(collector, e);
  }
  const { entries, stats } = buildDictionary(finish(collector), freq, { seed: 100, maxDefinitions: 100 });
  const tsv = serialize(entries);

  it("sends an irregular past to its verb, over a plain sense of the same part of speech", () => {
    expect(entries.get("got")).toEqual({ head: "got", link: "get" });
    expect(entries.get("went")).toEqual({ head: "went", link: "go" });
  });

  it("prefers the lower-case word for a key, unless it is only a letter", () => {
    expect(entries.get("is")).toEqual({ head: "is", link: "be" });
    expect(entries.get("i")?.head).toBe("I");
    expect(entries.get("i")?.text).toBe(
      "the speaker or writer, referred to as the grammatical subject, of a sentence",
    );
    expect(entries.get("a")?.text).toMatch(/^one; any indefinite example of/);
    expect(entries.get("paris")?.head).toBe("paris");
  });

  it("skips a spelling that only points back at its own key", () => {
    expect(entries.get("ok")).toEqual({ head: "OK", text: "all right, permitted" });
  });

  it("leaves out what the page can work out, and what nobody uses", () => {
    expect(entries.has("cats")).toBe(false);
    expect(stats.regularFormsLeftOut).toBeGreaterThanOrEqual(1);
    expect(entries.has("thee")).toBe(false);
    expect(entries.has("aboue")).toBe(false);
    expect(entries.has("100")).toBe(false);
    expect(entries.has("chat")).toBe(false);
  });

  it("serializes one sorted line per entry", () => {
    const lines = tsv.trimEnd().split("\n");
    expect(lines).toContain("got\t=get");
    expect(lines).toContain("cat\ta mammal of the family Felidae");
    const keys = lines.map((l) => l.split("\t")[0]?.toLowerCase() ?? "");
    expect([...keys].sort()).toEqual(keys);
  });

  it("produces a dictionary the page can expand, loops included", () => {
    const engine = new Engine(new English(parseDictionary(tsv)));
    const r = newestLayer(engine, "Got a cat", 1, 1000);
    expect(r.text).toBe(
      "to obtain; to acquire one; any indefinite example of; used to denote a singular item of a group a mammal of the family Felidae",
    );
    const get = engine.lookup("get");
    expect(get?.word).toBe("get");
    const got = r.cycles.find((c) => c.word === "Got");
    expect(got?.path).toEqual(["get", "obtain", "get"]);
  });
});
