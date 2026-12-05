// Numbers, reading time and the book comparison for the English page.

import { groupDigits, scientific } from "./format.ts";

/**
 * Average silent reading rate of adults reading English non-fiction: 238 words
 * a minute (Brysbaert, 2019, "How many words do we read per minute? A review
 * and meta-analysis of reading rate", Journal of Memory and Language 109).
 */
export const WORDS_PER_MINUTE = 238;

/**
 * Moby-Dick, counted with this page's own word rule on the Project Gutenberg
 * text (ebook #2701), from "CHAPTER 1. Loomings." to the end of the Epilogue.
 * The figure usually quoted, about 206,000, comes from counting by spaces.
 */
export const MOBY_DICK_WORDS = 212_552n;

const SECONDS_PER_YEAR = 31_557_600n; // Julian year
/** Age of the universe, about 13.8 billion years (Planck 2018: 13.787 ± 0.020 Gyr). */
export const UNIVERSE_YEARS = 13_800_000_000n;

const NAMES: [number, string][] = [
  [12, "trillion"],
  [9, "billion"],
  [6, "million"],
];

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

function threeDigits(v: number): string {
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return trimZeros(v.toFixed(digits));
}

/**
 * Below a million: digits with commas. Up to 10¹⁵: "3.57 million", "19.7 billion",
 * "450 trillion". Beyond: scientific notation.
 */
export function formatCountEn(n: bigint): string {
  if (n < 0n) return `-${formatCountEn(-n)}`;
  if (n < 1_000_000n) return groupDigits(n);
  if (n >= 10n ** 15n) return scientific(n);
  const digits = n.toString().length;
  for (let i = 0; i < NAMES.length; i++) {
    const [exp, name] = NAMES[i] as [number, string];
    if (digits <= exp) continue;
    const text = threeDigits(Number(n) / 10 ** exp);
    if (Number(text) >= 1000) {
      const up = NAMES[i - 1];
      return up ? `1 ${up[1]}` : scientific(n);
    }
    return `${text} ${name}`;
  }
  return groupDigits(n);
}

/** "1 word", "510 words", "3.57 million words" */
export function wordsEn(n: bigint): string {
  return `${formatCountEn(n)} ${n === 1n ? "word" : "words"}`;
}

/** total ÷ input, e.g. "14.3×" or "3.2 million×". */
export function formatRatioEn(total: bigint, input: number): string {
  if (input <= 0) return "—";
  const whole = total / BigInt(input);
  if (whole < 10_000n) {
    const v = Number(total) / input;
    return `${v < 100 ? trimZeros(v.toFixed(1)) : groupDigits(BigInt(Math.round(v)))}×`;
  }
  return `${formatCountEn(whole)}×`;
}

function oneDecimal(v: number): string {
  return v < 10 ? v.toFixed(1).replace(/\.0$/, "") : String(Math.round(v));
}

function unit(value: string, name: string): string {
  return `${value} ${name}${value === "1" ? "" : "s"}`;
}

export function readingTimeEn(words: bigint): string {
  if (words <= 0n) return "0 seconds";
  const secondsBig = (words * 60n) / BigInt(WORDS_PER_MINUTE);
  if (secondsBig < SECONDS_PER_YEAR) {
    const s = (Number(words) * 60) / WORDS_PER_MINUTE;
    if (s < 1) return "under a second";
    if (s < 60) return unit(String(Math.round(s)), "second");
    if (s < 3600) return unit(oneDecimal(s / 60), "minute");
    if (s < 86_400) return unit(oneDecimal(s / 3600), "hour");
    return unit(oneDecimal(s / 86_400), "day");
  }
  const years = secondsBig / SECONDS_PER_YEAR;
  if (years < UNIVERSE_YEARS) {
    if (years < 1_000_000n) return unit(oneDecimal(Number(secondsBig) / Number(SECONDS_PER_YEAR)), "year");
    return `${formatCountEn(years)} years`;
  }
  const times = years / UNIVERSE_YEARS;
  if (times < 10n) {
    const v = Number(years) / Number(UNIVERSE_YEARS);
    return `${v.toFixed(1).replace(/\.0$/, "")}× the age of the universe`;
  }
  return `${formatCountEn(times)}× the age of the universe`;
}

/**
 * How much of Moby-Dick this is, for a stat labelled "Of Moby-Dick":
 * "0.06%", "4%", "1 copy", "1.3 copies", "2.1 billion copies".
 */
export function mobyDicks(words: bigint): string {
  if (words <= 0n) return "none";
  if (words < MOBY_DICK_WORDS) {
    const pct = (Number(words) / Number(MOBY_DICK_WORDS)) * 100;
    if (pct < 0.01) return "a sliver";
    const text = pct < 1 ? trimZeros(pct.toFixed(pct < 0.1 ? 2 : 1)) : String(Math.min(99, Math.floor(pct)));
    return `${text}%`;
  }
  const whole = words / MOBY_DICK_WORDS;
  if (whole < 1000n) {
    const v = Number(words) / Number(MOBY_DICK_WORDS);
    const text = v < 10 ? trimZeros(v.toFixed(1)) : String(Math.round(v));
    return `${text} ${text === "1" ? "copy" : "copies"}`;
  }
  return `${formatCountEn(whole)} copies`;
}
