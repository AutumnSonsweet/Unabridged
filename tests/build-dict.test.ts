import { readFileSync } from "node:fs";
import OpenCC from "opencc-js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildDictionary,
  classifySense,
  cleanGloss,
  isUsableHeadword,
  parseCrossRef,
  pickSense,
  serialize,
} from "../scripts/build-dict.mjs";

const t2s = OpenCC.Converter({ from: "t", to: "cn" });
const tw2s = OpenCC.Converter({ from: "tw", to: "cn" });

describe("cleanGloss", () => {
  it("keeps the first numbered item only", () => {
    expect(cleanGloss("1.過去時的否定助詞。\n2.事物變化程度的持續否定。")).toBe("過去時的否定助詞");
  });

  it("drops examples after 例：", () => {
    expect(cleanGloss("第一人稱複數代詞。我們，我們的。例：我國，我校，我方。")).toBe(
      "第一人稱複數代詞。我們，我們的",
    );
  });

  it("removes romanisation in parentheses", () => {
    expect(cleanGloss("用於動詞和不 (bù)與得 (de)後，表示可能性。")).toBe("用於動詞和不與得後，表示可能性");
    expect(cleanGloss("斯大林 (Sīdàlín)的簡稱")).toBe("斯大林的簡稱");
  });

  it("removes wiki markup and dialect labels", () => {
    expect(cleanGloss("'''計時'''的[[器具]]")).toBe("計時的器具");
    expect(cleanGloss("<方>形容好占小便宜。")).toBe("形容好占小便宜");
    expect(cleanGloss("（替代寫法 伙） 同伴")).toBe("同伴");
  });

  it("turns inner parentheses into tortoise-shell brackets", () => {
    expect(cleanGloss("(正的) 奇數")).toBe("〔正的〕奇數");
  });

  it("drops pronunciation notes and quotations", () => {
    expect(cleanGloss("（kōng/ㄎㄨㄥ）没有东西的")).toBe("没有东西的");
    expect(cleanGloss("《儒林外史》：「愚兄老拙株守。」")).toBe("");
    expect(cleanGloss("奉。左傳·成公十六年：「承寡君之命以請」")).toBe("奉");
  });

  it("rejects placeholders", () => {
    expect(cleanGloss("...")).toBe("");
    expect(cleanGloss("此詞的含意不確定")).toBe("");
  });
});

describe("parseCrossRef", () => {
  it("reads 請見「X」", () => {
    expect(parseCrossRef("__NOTITLECONVERT__\n 關於「错」的發音和釋義，請見「錯」。")?.target).toBe("錯");
  });

  it("reads 同「X」", () => {
    expect(parseCrossRef("同「鬭」")?.target).toBe("鬭");
  });

  it("reads X的另一種寫法 with an inline gloss", () => {
    expect(parseCrossRef("蹦 (“跳”)的另一種寫法")).toEqual({ target: "蹦", fallback: "跳" });
  });

  it("leaves ordinary definitions alone", () => {
    expect(parseCrossRef("表示疑問的語氣")).toBeNull();
    expect(parseCrossRef("天干的簡稱。")).toBeNull();
  });
});

describe("pickSense", () => {
  it("skips literary, archaic and dialect senses", () => {
    const pick = pickSense([
      { glosses: ["箭靶的中心"], tags: ["literary"] },
      { glosses: ["浪費"], tags: ["Hokkien"] },
      { glosses: ["盾牌"], raw_tags: ["在標準漢語中已棄用"] },
      { glosses: ["用於定語後，表示從屬關係"] },
    ]);
    expect(pick).toMatchObject({ kind: "def", text: "用於定語後，表示從屬關係", tier: 0 });
  });

  it("falls back to the first sense when every sense is old", () => {
    const pick = pickSense([
      { glosses: ["古義一"], tags: ["archaic"] },
      { glosses: ["古義二"], tags: ["obsolete"] },
    ]);
    expect(pick).toMatchObject({ text: "古義一", tier: 2 });
  });

  it("prefers a meaning over a bare surname", () => {
    expect(pickSense([{ glosses: ["姓氏"] }, { glosses: ["感嘆的聲音"] }])).toMatchObject({
      text: "感嘆的聲音",
    });
  });

  it("ignores a gloss that only repeats the word", () => {
    expect(classifySense({ glosses: ["向"] }, "向")).toBeNull();
  });
});

describe("isUsableHeadword", () => {
  it("needs Han characters and a sane length", () => {
    expect(isUsableHeadword("我")).toBe(true);
    expect(isUsableHeadword("卡拉OK")).toBe(true);
    expect(isUsableHeadword("feather")).toBe(false);
    expect(isUsableHeadword("一二三四五六七八九")).toBe(false);
    expect(isUsableHeadword("两 个")).toBe(false);
  });
});

describe("buildDictionary on the sample", () => {
  let tsv = "";
  let stats: Record<string, number> = {};

  beforeAll(() => {
    const lines = readFileSync(new URL("./fixtures/sample.jsonl", import.meta.url), "utf8")
      .trim()
      .split("\n");
    const result = buildDictionary(
      lines.map((l) => JSON.parse(l)),
      { toSimplified: t2s, textToSimplified: tw2s },
    );
    tsv = serialize(result.entries);
    stats = result.stats;
  });

  const line = (word: string) => tsv.split("\n").find((l) => l.startsWith(`${word}\t`));

  it("keeps only zh entries with usable headwords", () => {
    expect(line("犬")).toBeUndefined();
    expect(line("feather")).toBeUndefined();
    expect(line("一二三四五六七八九")).toBeUndefined();
  });

  it("converts to simplified and remembers the source page", () => {
    expect(line("首页")).toBe("首页\t第一页；第一个页面\t首頁");
  });

  it("resolves 请见 references through the traditional page", () => {
    expect(line("吗")).toBe("吗\t表示疑问的语气\t嗎");
  });

  it("drops a reference that loops back to an empty page", () => {
    expect(line("错")).toBeUndefined();
    expect(stats.droppedUnresolved).toBeGreaterThanOrEqual(1);
  });

  it("merges colliding headwords, preferring the native simplified entry", () => {
    // 干, 乾 and 幹 all become 干; the page that was already 干 wins.
    expect(line("干")).toBe("干\t关系；关联；瓜葛");
  });

  it("stores 同「X」 as an alias", () => {
    expect(line("斗")).toBe("斗\t=鬭\t鬥");
    expect(line("鬭")).toBe("鬭\t争打，对打");
  });

  it("uses the inline gloss when the referenced word is missing", () => {
    expect(line("蹦跶")).toBe("蹦跶\t跳\t蹦躂");
  });

  it("cleans markup and skips quotations and dialect senses", () => {
    expect(line("钟表")).toBe("钟表\t计时的器具\t鐘錶");
    expect(line("我")).toBe("我\t第一人称代词");
    expect(line("的")).toBe("的\t用于定语后，表示从属关系");
    expect(line("了")).toBe("了\t用于动词和不与得后，表示可能性");
    expect(line("单数")).toBe("单数\t〔正的〕奇数\t單數");
  });

  it("writes sorted lines with a trailing newline", () => {
    const rows = tsv.trimEnd().split("\n");
    const words = rows.map((r) => r.split("\t")[0] as string);
    expect(words).toEqual([...words].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(tsv.endsWith("\n")).toBe(true);
  });
});
