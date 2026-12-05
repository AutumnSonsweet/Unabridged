// "How long would it take to read this aloud at 5 characters a second?"

import { cnUnit, formatCount } from "./format.ts";

export const CHARS_PER_SECOND = 5;
const SECONDS_PER_YEAR = 31_557_600n; // Julian year
/** Age of the universe, about 13.8 billion years (Planck 2018: 13.787 ± 0.020 Gyr). */
export const UNIVERSE_YEARS = 13_800_000_000n;

function oneDecimal(v: number): string {
  return v < 10 ? v.toFixed(1).replace(/\.0$/, "") : String(Math.round(v));
}

export function readingTime(chars: bigint): string {
  if (chars <= 0n) return "0 秒";
  const secondsBig = chars / BigInt(CHARS_PER_SECOND);
  if (secondsBig < 31_557_600n) {
    const s = Number(chars) / CHARS_PER_SECOND;
    if (s < 1) return "不到 1 秒";
    if (s < 60) return `${Math.round(s)} 秒`;
    if (s < 3600) return `${oneDecimal(s / 60)} 分钟`;
    if (s < 86_400) return `${oneDecimal(s / 3600)} 小时`;
    return `${oneDecimal(s / 86_400)} 天`;
  }
  const years = secondsBig / SECONDS_PER_YEAR;
  if (years < UNIVERSE_YEARS) {
    if (years < 10_000n) {
      return `${oneDecimal(Number(secondsBig) / Number(SECONDS_PER_YEAR))} 年`;
    }
    return cnUnit(formatCount(years), "年");
  }
  const times = years / UNIVERSE_YEARS;
  if (times < 10n) {
    const v = Number(years) / Number(UNIVERSE_YEARS);
    return `宇宙年龄的 ${v.toFixed(1).replace(/\.0$/, "")} 倍`;
  }
  return `宇宙年龄的 ${cnUnit(formatCount(times), "倍")}`;
}
