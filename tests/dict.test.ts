import { describe, expect, it } from "vitest";
import { defOwner, entryInfo, hasDefinition, parseDictionary } from "../src/worker/dict.ts";
import { dictOf } from "./helpers.ts";

describe("parseDictionary", () => {
  it("reads words, definitions and source pages", () => {
    const d = dictOf(["首页\t网站的主要网页\t首頁", "高\t离地面远"]);
    const id = d.index.get("首页") as number;
    expect(d.defs[id]).toBe("网站的主要网页");
    expect(d.src[id]).toBe("首頁");
    expect(d.src[d.index.get("高") as number]).toBeUndefined();
  });

  it("ignores comments, blank lines and CRLF endings", () => {
    const d = parseDictionary("# comment\r\n\r\n高\t离地面远\r\n低\t离地面近\r\n");
    expect(d.words).toEqual(["高", "低"]);
    expect(d.defs[1]).toBe("离地面近");
  });

  it("resolves aliases to the entry that owns the definition", () => {
    const d = dictOf(["斗\t=鬭\t鬥", "鬭\t争打，对打"]);
    const dou = d.index.get("斗") as number;
    expect(defOwner(d, dou)).toBe(d.index.get("鬭"));
    expect(hasDefinition(d, dou)).toBe(true);
    expect(entryInfo(d, dou)).toEqual({
      word: "斗",
      definition: "争打，对打",
      via: "鬭",
      page: "鬭",
      supplement: false,
    });
  });

  it("drops aliases that point nowhere", () => {
    const d = dictOf(["甲\t=乙"]);
    expect(hasDefinition(d, 0)).toBe(false);
    expect(entryInfo(d, 0)).toBeNull();
  });

  it("lets the supplement override and add entries", () => {
    const d = dictOf(["的\t明亮\t的", "人\t智人"], ["的\t放在修饰语后面", "错\t不正确"]);
    const de = entryInfo(d, d.index.get("的") as number);
    expect(de).toMatchObject({ definition: "放在修饰语后面", supplement: true, page: "的" });
    expect(entryInfo(d, d.index.get("错") as number)).toMatchObject({
      definition: "不正确",
      supplement: true,
    });
    expect(entryInfo(d, d.index.get("人") as number)).toMatchObject({ supplement: false });
  });

  it("tracks the longest word per first and last character", () => {
    const d = dictOf(["中\ta", "中国\tb", "中华人民\tc", "美国\td"]);
    expect(d.maxFwd.get("中".charCodeAt(0))).toBe(4);
    expect(d.maxBwd.get("国".charCodeAt(0))).toBe(2);
  });
});
