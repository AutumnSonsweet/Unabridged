// "Printed out, how tall a stack would it make?" One line under the numbers.
//
// Assumptions, stated on the page: single-sided pages, 1,000 characters to a
// Chinese page and 500 words to an English one, 0.1 mm a sheet (80 g/m²
// office paper).

import { formatCountEn } from "./en.ts";
import { cnUnit, formatCount } from "./format.ts";

export const CHARS_PER_PAGE = 1000n;
export const WORDS_PER_PAGE = 500n;

/** Sheets in a metre, at 0.1 mm a sheet. */
const SHEETS_PER_M = 10_000n;
const M_PER_KM = 1000n;
/** Mean Earth–Moon distance, 384,400 km. */
const MOON_M = 384_400_000n;
/** The astronomical unit, 149,597,870,700 m (IAU 2012). */
const AU_M = 149_597_870_700n;
/** The light-year, 9,460,730,472,580,800 m (IAU). */
const LY_M = 9_460_730_472_580_800n;
/** The observable universe is about 93 billion light-years across. */
const UNIVERSE_LY = 93_000_000_000n;

type Rung =
  | { kind: "pages"; pages: bigint }
  | { kind: "m" | "km" | "ly"; value: string }
  | { kind: "moon" | "sun" | "universe"; times: string };

function oneDecimal(v: number): string {
  return v < 10 ? v.toFixed(1).replace(/\.0$/, "") : String(Math.round(v));
}

/** a ÷ b for bigints, to one decimal below 10 and whole above. */
function ratio(a: bigint, b: bigint, big: (n: bigint) => string): string {
  const whole = a / b;
  if (whole < 10_000n) return oneDecimal(Number((a * 1000n) / b) / 1000);
  return big(whole);
}

function rung(units: bigint, perPage: bigint, big: (n: bigint) => string): Rung {
  const sheets = units <= 0n ? 0n : (units + perPage - 1n) / perPage;
  if (sheets < SHEETS_PER_M) return { kind: "pages", pages: sheets };
  // Heights in units of a sheet (0.1 mm), so everything stays exact.
  const at = (metres: bigint) => metres * SHEETS_PER_M;
  if (sheets < at(M_PER_KM)) return { kind: "m", value: ratio(sheets, SHEETS_PER_M, big) };
  if (sheets < at(MOON_M)) return { kind: "km", value: ratio(sheets, at(M_PER_KM), big) };
  if (sheets < at(AU_M)) return { kind: "moon", times: ratio(sheets, at(MOON_M), big) };
  if (sheets < at(LY_M)) return { kind: "sun", times: ratio(sheets, at(AU_M), big) };
  if (sheets < at(LY_M * UNIVERSE_LY)) return { kind: "ly", value: ratio(sheets, at(LY_M), big) };
  return { kind: "universe", times: ratio(sheets, at(LY_M * UNIVERSE_LY), big) };
}

export function stackZh(chars: bigint): string {
  const r = rung(chars, CHARS_PER_PAGE, formatCount);
  const lead = `按每页 ${CHARS_PER_PAGE} 字打印，`;
  switch (r.kind) {
    case "pages":
      return `${lead}一共 ${r.pages} 页。`;
    case "m":
      return `${lead}摞起来有 ${cnUnit(r.value, "米高")}。`;
    case "km":
      return `${lead}摞起来有 ${cnUnit(r.value, "公里高")}。`;
    case "moon":
      return r.times === "1"
        ? `${lead}摞起来够得着月亮。`
        : `${lead}摞起来是地球到月亮的 ${cnUnit(r.times, "倍")}。`;
    case "sun":
      return r.times === "1"
        ? `${lead}摞起来够得着太阳。`
        : `${lead}摞起来是地球到太阳的 ${cnUnit(r.times, "倍")}。`;
    case "ly":
      return `${lead}摞起来有 ${cnUnit(r.value, "光年高")}。`;
    case "universe":
      return r.times === "1"
        ? `${lead}摞起来能横穿可观测宇宙。`
        : `${lead}摞起来是可观测宇宙直径的 ${cnUnit(r.times, "倍")}。`;
  }
}

const over = (times: string) => (times === "1" ? "" : ` ${times} times over`);

export function stackEn(words: bigint): string {
  const r = rung(words, WORDS_PER_PAGE, formatCountEn);
  const lead = `Printed at ${WORDS_PER_PAGE} words a page,`;
  switch (r.kind) {
    case "pages":
      return `${lead} that is ${formatCountEn(r.pages)} ${r.pages === 1n ? "page" : "pages"}.`;
    case "m":
      return `${lead} it stacks ${r.value} m high.`;
    case "km":
      return `${lead} it stacks ${r.value} km high.`;
    case "moon":
      return `${lead} it would reach the Moon${over(r.times)}.`;
    case "sun":
      return `${lead} it would reach the Sun${over(r.times)}.`;
    case "ly":
      return `${lead} it stacks ${r.value} light-years high.`;
    case "universe":
      return `${lead} it would cross the observable universe${over(r.times)}.`;
  }
}
