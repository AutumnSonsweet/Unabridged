import { describe, expect, it } from "vitest";
import { backwardMaxMatch, forwardMaxMatch, segment, type Token } from "../src/worker/segment.ts";
import { dictOf } from "./helpers.ts";

const dict = dictOf([
  "研究\tx",
  "研究生\tx",
  "生命\tx",
  "命\tx",
  "的\tx",
  "起源\tx",
  "结婚\tx",
  "和\tx",
  "尚未\tx",
  "和尚\tx",
  "结婚的\tx",
  "未\tx",
  "我\tx",
  "错\tx",
  "了\tx",
  "错了\tx",
  "今年\tx",
  "没\tx",
  "干\tx",
  "啥\tx",
  "卡拉OK\tx",
  "甲\tx",
  "甲乙\tx",
  "乙丙丁戊\tx",
  "丙\tx",
  "丁\tx",
  "戊\tx",
  "子\tx",
  "子丑\tx",
  "丑寅卯\tx",
]);

const words = (tokens: Token[]) => tokens.map((t) => (typeof t === "number" ? dict.words[t] : `[${t}]`));

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

describe("maximum matching", () => {
  it("forward and backward disagree on a classic case", () => {
    expect(words(forwardMaxMatch("研究生命的起源", dict))).toEqual(["研究生", "命", "的", "起源"]);
    expect(words(backwardMaxMatch("研究生命的起源", dict))).toEqual(["研究", "生命", "的", "起源"]);
  });

  it("bidirectional picks the backward result on a tie with fewer single characters", () => {
    expect(words(segment("研究生命的起源", dict))).toEqual(["研究", "生命", "的", "起源"]);
  });

  it("bidirectional picks fewer tokens", () => {
    // forward: 甲乙 / 丙 / 丁 / 戊 (4); backward: 甲 / 乙丙丁戊 (2)
    expect(words(segment("甲乙丙丁戊", dict))).toEqual(["甲", "乙丙丁戊"]);
  });

  it("bidirectional goes backward on a full tie", () => {
    // both give four tokens with one single character each
    expect(words(forwardMaxMatch("结婚的和尚未结婚的", dict))).toEqual(["结婚的", "和尚", "未", "结婚的"]);
    expect(words(segment("结婚的和尚未结婚的", dict))).toEqual(["结婚的", "和", "尚未", "结婚的"]);
  });

  it("counts unknown characters as tokens", () => {
    // forward: 子丑 + two unknown characters; backward: 子 + 丑寅卯
    expect(words(forwardMaxMatch("子丑寅卯", dict))).toEqual(["子丑", "[寅卯]"]);
    expect(words(segment("子丑寅卯", dict))).toEqual(["子", "丑寅卯"]);
  });

  it("segments the examples", () => {
    expect(words(segment("我错了", dict))).toEqual(["我", "错了"]);
    expect(words(segment("今年没干啥", dict))).toEqual(["今年", "没", "干", "啥"]);
  });

  it("keeps unknown characters as merged leaves", () => {
    expect(words(segment("我，错！！", dict))).toEqual(["我", "[，]", "错", "[！！]"]);
    expect(words(segment("abc123", dict))).toEqual(["[abc123]"]);
  });

  it("matches words that mix scripts", () => {
    expect(words(segment("我卡拉OK", dict))).toEqual(["我", "卡拉OK"]);
  });

  it("never splits a surrogate pair", () => {
    const tokens = segment("我😀错𠀀", dict);
    expect(words(tokens)).toEqual(["我", "[😀]", "错", "[𠀀]"]);
    for (const t of tokens) {
      if (typeof t !== "string") continue;
      expect(isLow(t.charCodeAt(0))).toBe(false);
      expect(isHigh(t.charCodeAt(t.length - 1))).toBe(false);
    }
  });

  it("returns nothing for an empty string", () => {
    expect(segment("", dict)).toEqual([]);
  });

  it("round-trips: tokens join back to the input", () => {
    const input = "研究生命的起源，结婚的和尚未结婚的😀";
    const joined = segment(input, dict)
      .map((t) => (typeof t === "number" ? dict.words[t] : t))
      .join("");
    expect(joined).toBe(input);
  });
});
