import { describe, expect, it } from "vitest";
import { MAX_CYCLE_DEPTH, shortestCycle } from "../src/worker/cycles.ts";
import { Expander } from "../src/worker/expand.ts";
import { dictOf } from "./helpers.ts";

function cycleOf(lines: string[], start: string, maxDepth?: number): string[] | null {
  const dict = dictOf(lines);
  const ex = new Expander(dict);
  const path = shortestCycle(ex, dict.index.get(start) as number, maxDepth);
  return path ? path.map((id) => dict.words[id] as string) : null;
}

describe("shortestCycle", () => {
  it("finds a two-step loop", () => {
    expect(cycleOf(["高\t不低", "低\t不高", "不\t否定"], "高")).toEqual(["高", "低", "高"]);
  });

  it("finds a word defined by itself", () => {
    expect(cycleOf(["圈\t一个圈"], "圈")).toEqual(["圈", "圈"]);
  });

  it("prefers the shortest of several loops", () => {
    const lines = ["甲\t乙丙", "乙\t丁", "丁\t戊", "戊\t甲", "丙\t甲"];
    expect(cycleOf(lines, "甲")).toEqual(["甲", "丙", "甲"]);
  });

  it("returns null when nothing comes back", () => {
    expect(cycleOf(["甲\t乙", "乙\t丙", "丙\t句号"], "甲")).toBeNull();
  });

  it("returns null for a word without a definition", () => {
    expect(cycleOf(["甲\t=无"], "甲")).toBeNull();
  });

  it("follows aliases through their definitions", () => {
    expect(cycleOf(["对\t=對", "對\t不错", "错\t不对", "不\t否"], "错")).toEqual(["错", "对", "错"]);
  });

  it("gives up after the depth limit", () => {
    // a ring of 10 words: 一 → 二 → … → 十 → 一
    const ring = "一二三四五六七八九十".split("");
    const lines = ring.map((w, i) => `${w}\t${ring[(i + 1) % ring.length]}`);
    expect(cycleOf(lines, "一")).toBeNull();
    expect(cycleOf(lines, "一", 10)).toHaveLength(11);
    expect(MAX_CYCLE_DEPTH).toBe(8);
  });

  it("finds a ring of exactly eight steps", () => {
    const ring = "一二三四五六七八".split("");
    const lines = ring.map((w, i) => `${w}\t${ring[(i + 1) % ring.length]}`);
    expect(cycleOf(lines, "一")).toEqual([...ring, "一"]);
  });
});
