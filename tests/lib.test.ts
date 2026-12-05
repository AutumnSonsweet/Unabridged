import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readingTime } from "../src/lib/duration.ts";
import {
  formatCountEn,
  formatRatioEn,
  MOBY_DICK_WORDS,
  mobyDicks,
  readingTimeEn,
  WORDS_PER_MINUTE,
  wordsEn,
} from "../src/lib/en.ts";
import { fileSlug, loopFileName, NAME_CHARS, textFileName } from "../src/lib/filename.ts";
import { cnUnit, formatCount, formatRatio, groupDigits, scientific, superscript } from "../src/lib/format.ts";
import { stackEn, stackZh } from "../src/lib/stack.ts";
import { addressFor, buildHash, parseHash, viewFromQuery } from "../src/lib/url.ts";
import { excerpt } from "../src/ui/loop-card.ts";
import { wallFontSize } from "../src/ui/wall.ts";

describe("cnUnit", () => {
  it("spaces digits from Chinese but not 万 or 亿", () => {
    expect(cnUnit("5000", "字")).toBe("5000 字");
    expect(cnUnit("8689万", "字")).toBe("8689万字");
    expect(cnUnit("3.2万亿", "倍")).toBe("3.2万亿倍");
    expect(cnUnit("9.99 × 10¹⁵", "年")).toBe("9.99 × 10¹⁵ 年");
  });
});

describe("formatCount", () => {
  it("prints small numbers as they are", () => {
    expect(formatCount(0n)).toBe("0");
    expect(formatCount(75n)).toBe("75");
    expect(formatCount(9999n)).toBe("9999");
  });

  it("uses 万, 亿 and 万亿 below 10¹⁶", () => {
    expect(formatCount(10_000n)).toBe("1万");
    expect(formatCount(146_239n)).toBe("14.6万");
    expect(formatCount(1_970_285_432n)).toBe("19.7亿");
    expect(formatCount(3_200_000_000_000n)).toBe("3.2万亿");
    expect(formatCount(9_999_999_999_999_999n)).toBe("9.99 × 10¹⁵");
  });

  it("rolls over instead of printing 10000万", () => {
    expect(formatCount(99_996_000n)).toBe("1亿");
    expect(formatCount(999_960_000_000n)).toBe("1万亿");
  });

  it("switches to scientific notation from 10¹⁶", () => {
    expect(formatCount(10n ** 16n)).toBe("1 × 10¹⁶");
    expect(formatCount(357_269_469_541_621_296n)).toBe("3.57 × 10¹⁷");
    expect(
      formatCount(62348369122626452685971184330190866172174454794041295584070748673941949502819373189n),
    ).toBe("6.23 × 10⁸²");
  });

  it("never prints NaN, undefined or Infinity", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 400n }), (n) => {
        const s = formatCount(n);
        expect(s).not.toMatch(/NaN|undefined|Infinity|e\+/);
        expect(s.length).toBeGreaterThan(0);
      }),
    );
  });
});

describe("other number helpers", () => {
  it("groups digits", () => {
    expect(groupDigits(146239n)).toBe("146,239");
    expect(groupDigits(999n)).toBe("999");
  });

  it("writes superscripts and scientific notation", () => {
    expect(superscript(40)).toBe("⁴⁰");
    expect(scientific(99_999n)).toBe("9.99 × 10⁴");
  });

  it("formats the ratio", () => {
    expect(formatRatio(75n, 3)).toBe("25");
    expect(formatRatio(488n, 3)).toBe("163");
    expect(formatRatio(35n, 5)).toBe("7");
    expect(formatRatio(146_239n, 3)).toBe("4.87万");
    expect(formatRatio(10n ** 40n, 3)).toBe("3.33 × 10³⁹");
    expect(formatRatio(10n, 0)).toBe("—");
  });
});

describe("readingTime", () => {
  it("scales from seconds to the age of the universe", () => {
    expect(readingTime(0n)).toBe("0 秒");
    expect(readingTime(3n)).toBe("不到 1 秒");
    expect(readingTime(75n)).toBe("15 秒");
    expect(readingTime(488n)).toBe("1.6 分钟");
    expect(readingTime(146_239n)).toBe("8.1 小时");
    expect(readingTime(5_000_000n)).toBe("12 天");
    expect(readingTime(1_970_285_432n)).toBe("12 年");
    expect(readingTime(10n ** 14n)).toBe("63.4万年");
    expect(readingTime(357_269_469_541_621_296n)).toBe("22.6亿年");
  });

  it("compares with the universe for huge numbers", () => {
    const t = readingTime(10n ** 40n);
    expect(t.startsWith("宇宙年龄的")).toBe(true);
    expect(t).toMatch(/倍$/);
    expect(readingTime(2n * 13_800_000_000n * 31_557_600n * 5n)).toBe("宇宙年龄的 2 倍");
  });
});

describe("share links", () => {
  it("round-trips text and depth", () => {
    expect(parseHash(buildHash({ q: "我错了", d: 6 }))).toEqual({ q: "我错了", d: 6 });
    expect(parseHash("#q=我错了&d=6")).toEqual({ q: "我错了", d: 6 });
  });

  it("defaults and clamps the depth", () => {
    expect(parseHash("#q=收到")).toEqual({ q: "收到", d: 1 });
    expect(parseHash("#q=收到&d=500")).toEqual({ q: "收到", d: 99 });
    expect(parseHash("#q=收到&d=-3")).toEqual({ q: "收到", d: 1 });
  });

  it("survives garbage", () => {
    expect(parseHash("")).toBeNull();
    expect(parseHash("#")).toBeNull();
    expect(parseHash("#q=")).toBeNull();
    expect(parseHash("#q=%E4%B8")).toBeNull();
    expect(parseHash("#d=3")).toBeNull();
  });

  it("caps the text at 30 characters", () => {
    const long = "我".repeat(40);
    expect(parseHash(buildHash({ q: long, d: 1 }))?.q).toBe("我".repeat(30));
  });

  it("round-trips any short string", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 30, unit: "grapheme" }),
        fc.integer({ min: 0, max: 99 }),
        (q, d) => {
          const trimmed = Array.from(q.trim()).slice(0, 30).join("");
          fc.pre(trimmed !== "");
          expect(parseHash(buildHash({ q, d }))).toEqual({ q: trimmed, d });
        },
      ),
    );
  });
});

describe("the view in the address", () => {
  it("reads ?view=layers and treats anything else as the default", () => {
    expect(viewFromQuery("?view=layers")).toBe("layers");
    expect(viewFromQuery("?view=tele")).toBe("tele");
    expect(viewFromQuery("")).toBeNull();
    expect(viewFromQuery("?view=notes")).toBeNull();
    expect(viewFromQuery("?view=brackets")).toBeNull();
    expect(viewFromQuery("?view=LAYERS")).toBeNull();
  });

  it("writes ?view= only for layers and keeps other parameters", () => {
    expect(addressFor("/", "", "layers", "#q=x&d=2")).toBe("/?view=layers#q=x&d=2");
    expect(addressFor("/", "?view=layers", "tele", "#q=x&d=2")).toBe("/#q=x&d=2");
    expect(addressFor("/en/", "?view=notes", "tele", "#q=x&d=1")).toBe("/en/#q=x&d=1");
    expect(addressFor("/", "?utm=a&view=brackets", "layers", "")).toBe("/?utm=a&view=layers");
    expect(addressFor("/", "?utm=a", "tele", "#q=y&d=3")).toBe("/?utm=a#q=y&d=3");
  });

  it("keeps the opened words of a link with no view in the hash", () => {
    expect(parseHash("#q=我错了&d=2&open=0:1")).toEqual({ q: "我错了", d: 2, open: "0:1" });
    expect(parseHash("#q=我错了&d=2&view=tele&open=0:1")).toMatchObject({ view: "tele", open: "0:1" });
    expect(parseHash("#q=我错了&d=2&view=layers&open=0:1")).toEqual({ q: "我错了", d: 2, view: "layers" });
    expect(parseHash("#q=我错了&d=2&view=notes")).toEqual({ q: "我错了", d: 2 });
  });
});

describe("file names for the downloaded text", () => {
  it("names a file after the sentence and the layer", () => {
    expect(textFileName("zh", "我错了", 3)).toBe("套娃词典-我错了-第3层.txt");
    expect(textFileName("en", "Sorry", 3)).toBe("unabridged-sorry-layer-3.txt");
    expect(textFileName("en", "I'm sorry", 1)).toBe("unabridged-im-sorry-layer-1.txt");
  });

  it("names a loop image after its word", () => {
    expect(loopFileName("zh", "甜")).toBe("套娃词典-甜-绕圈.png");
    expect(loopFileName("en", "worry")).toBe("unabridged-worry-loop.png");
  });

  it("keeps letters and digits only, one hyphen between them", () => {
    expect(fileSlug("zh", "今年，没干啥？！")).toBe("今年-没干啥");
    expect(fileSlug("en", '  "You up?" / no:worries*  ')).toBe("you-up-no-worries");
    expect(fileSlug("en", "Don’t <panic>")).toBe("dont-panic");
    expect(fileSlug("zh", "a/b\\c:d")).toBe("a-b-c-d");
    expect(fileSlug("en", "Café 2024")).toBe("café-2024");
  });

  it("caps the length and never ends on a hyphen", () => {
    expect(Array.from(fileSlug("zh", "我".repeat(30)))).toHaveLength(NAME_CHARS.zh);
    const en = fileSlug("en", "word ".repeat(30));
    expect(en.length).toBeLessThanOrEqual(NAME_CHARS.en);
    expect(en.endsWith("-")).toBe(false);
    expect(fileSlug("zh", "😀".repeat(20))).toBe("全文");
  });

  it("falls back to a word when nothing usable is left", () => {
    expect(fileSlug("zh", "！？。")).toBe("全文");
    expect(fileSlug("en", "?!")).toBe("text");
    expect(textFileName("en", "...", 2)).toBe("unabridged-text-layer-2.txt");
  });

  it("never puts a character Windows or macOS refuses into a name", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), fc.constantFrom("zh" as const, "en" as const), (s, lang) => {
        const name = textFileName(lang, s, 7);
        expect(/[<>:"/\\|?*]/.test(name)).toBe(false);
        expect([...name].some((c) => (c.codePointAt(0) ?? 0) < 0x20)).toBe(false);
        expect(name.endsWith(".txt")).toBe(true);
      }),
    );
  });
});

describe("wall helpers", () => {
  it("shrinks the font but never below 12px", () => {
    expect(wallFontSize(30)).toBe(22);
    expect(wallFontSize(500)).toBeLessThan(22);
    expect(wallFontSize(50_000)).toBe(12);
    for (let n = 1; n < 1e6; n *= 3) {
      const s = wallFontSize(n);
      expect(s).toBeGreaterThanOrEqual(12);
      expect(s).toBeLessThanOrEqual(22);
    }
  });
});

describe("English numbers", () => {
  it("groups digits below a million and names the big ones", () => {
    expect(formatCountEn(0n)).toBe("0");
    expect(formatCountEn(95_454n)).toBe("95,454");
    expect(formatCountEn(999_999n)).toBe("999,999");
    expect(formatCountEn(3_570_000n)).toBe("3.57 million");
    expect(formatCountEn(19_700_000_000n)).toBe("19.7 billion");
    expect(formatCountEn(450_000_000_000_000n)).toBe("450 trillion");
    expect(formatCountEn(10n ** 15n)).toBe("1 × 10¹⁵");
  });

  it("never rounds up into the wrong name", () => {
    expect(formatCountEn(999_999_999n)).toBe("1 billion");
  });

  it("says word or words", () => {
    expect(wordsEn(1n)).toBe("1 word");
    expect(wordsEn(124n)).toBe("124 words");
  });

  it("prints growth with a times sign", () => {
    expect(formatRatioEn(124n, 2)).toBe("62×");
    expect(formatRatioEn(95_454n, 2)).toBe("47,727×");
    expect(formatRatioEn(5n, 0)).toBe("—");
  });
});

describe("English reading time", () => {
  it("reads 238 words a minute", () => {
    expect(WORDS_PER_MINUTE).toBe(238);
    expect(readingTimeEn(0n)).toBe("0 seconds");
    expect(readingTimeEn(3n)).toBe("under a second");
    expect(readingTimeEn(238n)).toBe("1 minute");
    expect(readingTimeEn(124n)).toBe("31 seconds");
    expect(readingTimeEn(95_454n)).toBe("6.7 hours");
  });

  it("moves on to years and the age of the universe", () => {
    expect(readingTimeEn(238n * 60n * 24n * 400n)).toBe("1.1 years");
    const universe = 238n * 525_960n * 13_800_000_000n; // words a minute × minutes a year × years
    expect(readingTimeEn(universe * 3n)).toBe("3× the age of the universe");
    expect(readingTimeEn(universe * 10n ** 20n)).toBe("1 × 10²⁰× the age of the universe");
  });
});

describe("Moby-Dick", () => {
  it("is 212,552 words by this page's count", () => {
    expect(MOBY_DICK_WORDS).toBe(212_552n);
  });

  it("gives a share below one book and copies above", () => {
    expect(mobyDicks(0n)).toBe("none");
    expect(mobyDicks(10n)).toBe("a sliver");
    expect(mobyDicks(124n)).toBe("0.06%");
    expect(mobyDicks(95_454n)).toBe("44%");
    expect(mobyDicks(212_551n)).toBe("99%");
    expect(mobyDicks(212_552n)).toBe("1 copy");
    expect(mobyDicks(276_318n)).toBe("1.3 copies");
    expect(mobyDicks(212_552n * 2_000_000_000n)).toBe("2 billion copies");
  });
});

describe("how tall the text stacks, printed", () => {
  it("counts pages until the pile is a metre high", () => {
    expect(stackZh(182n)).toBe("按每页 1000 字打印，一共 1 页。");
    expect(stackZh(1001n)).toBe("按每页 1000 字打印，一共 2 页。");
    expect(stackZh(9_999_000n)).toBe("按每页 1000 字打印，一共 9999 页。");
    expect(stackEn(158n)).toBe("Printed at 500 words a page, that is 1 page.");
    expect(stackEn(4_999_500n)).toBe("Printed at 500 words a page, that is 9,999 pages.");
  });

  it("then goes by metres, kilometres, the Moon, the Sun, light-years and the universe", () => {
    expect(stackZh(10_000_000n)).toBe("按每页 1000 字打印，摞起来有 1 米高。");
    expect(stackZh(140_200_000_000n)).toBe("按每页 1000 字打印，摞起来有 14 公里高。");
    expect(stackZh(3_844_000_000_000_000n)).toBe("按每页 1000 字打印，摞起来够得着月亮。");
    expect(stackZh(2n * 10n ** 18n)).toBe("按每页 1000 字打印，摞起来是地球到太阳的 1.3 倍。");
    expect(stackZh(10n ** 24n)).toBe("按每页 1000 字打印，摞起来有 11 光年高。");
    expect(stackZh(118n * 10n ** 85n)).toBe("按每页 1000 字打印，摞起来是可观测宇宙直径的 1.34 × 10⁵³ 倍。");
    expect(stackEn(70_200_000_000n)).toBe("Printed at 500 words a page, it stacks 14 km high.");
    expect(stackEn(10n ** 18n)).toBe("Printed at 500 words a page, it would reach the Sun 1.3 times over.");
    expect(stackEn(59n * 10n ** 85n)).toBe(
      "Printed at 500 words a page, it would cross the observable universe 1.34 × 10⁵³ times over.",
    );
  });

  it("never goes down as the text grows", () => {
    const rank = (s: string) =>
      ["页", "米高", "公里高", "月亮", "太阳", "光年", "宇宙"].findIndex((k) => s.includes(k));
    let last = 0;
    for (let e = 0n; e < 90n; e++) {
      const r = rank(stackZh(10n ** e));
      expect(r).toBeGreaterThanOrEqual(last);
      last = r;
    }
  });
});

describe("a step of a loop, cut to fit a card", () => {
  const step = {
    definition: "由甘蔗、甜菜、米、麦等提制成的甜性物质；食糖",
    mark: [4, 5] as [number, number],
  };
  const text = (budget: number, words = false, s = step) =>
    excerpt(s, budget, words, words ? "…" : "……")
      .map((p) => (p.hl ? `[${p.text}]` : p.text))
      .join("");

  it("keeps the whole definition when it fits", () => {
    expect(text(40)).toBe("由甘蔗、[甜]菜、米、麦等提制成的甜性物质；食糖");
  });

  it("cuts around the marked word and says where it cut", () => {
    expect(text(10)).toBe("由甘蔗、[甜]菜、米、麦……");
    const late = { definition: "很稳，不容易变动；也指坚持不改", mark: [14, 15] as [number, number] };
    expect(text(6, false, late)).toBe("……也指坚持不[改]");
  });

  it("cuts English between words", () => {
    const en = {
      definition: "of a person, regretful or apologetic for one's actions",
      mark: [13, 22] as [number, number],
    };
    expect(text(4, true, en)).toBe("…person, [regretful] or apologetic…");
  });
});
