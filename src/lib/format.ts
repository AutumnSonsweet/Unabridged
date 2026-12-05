// Number formatting for very large exact counts.

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";

export function superscript(n: number): string {
  return String(n)
    .split("")
    .map((d) => SUPERSCRIPT[Number(d)] ?? d)
    .join("");
}

const UNITS: [number, string][] = [
  [12, "万亿"],
  [8, "亿"],
  [4, "万"],
];

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/** Three significant digits, rounded; returns the text and the rounded value. */
function threeDigits(v: number): string {
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return trimZeros(v.toFixed(digits));
}

/** "3.2 × 10¹⁶" with the mantissa truncated, never rounded up past 9.99. */
export function scientific(n: bigint): string {
  const s = n.toString();
  const exp = s.length - 1;
  const mantissa = trimZeros(`${s[0]}.${s.slice(1, 3).padEnd(2, "0")}`);
  return `${mantissa} × 10${superscript(exp)}`;
}

/**
 * Below 10⁴: plain digits. Up to 10¹⁶: 万 / 亿 / 万亿. Beyond: scientific notation.
 */
export function formatCount(n: bigint): string {
  if (n < 0n) return `-${formatCount(-n)}`;
  if (n < 10_000n) return n.toString();
  if (n >= 10n ** 16n) return scientific(n);
  const s = n.toString();
  for (let i = UNITS.length - 1; i >= 0; i--) {
    const [exp, unit] = UNITS[i] as [number, string];
    const next = UNITS[i - 1];
    if (next && s.length > next[0]) continue;
    const v = Number(n) / 10 ** exp;
    const text = threeDigits(v);
    if (Number(text) >= 10_000) {
      if (next) return `${threeDigits(Number(n) / 10 ** next[0])}${next[1]}`;
      return scientific(n);
    }
    return `${text}${unit}`;
  }
  return scientific(n);
}

/**
 * A number and the Chinese after it, spaced like the rest of the text: a space
 * between digits and Chinese (5000 字), none after 万 or 亿 (8689万字).
 */
export function cnUnit(num: string, unit: string): string {
  return /\p{Script=Han}$/u.test(num) ? `${num}${unit}` : `${num} ${unit}`;
}

/** 1234567 → "1,234,567" */
export function groupDigits(n: bigint): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** total ÷ input, e.g. "14.3" or "3.2万" or "1.2 × 10⁴⁰". */
export function formatRatio(total: bigint, input: number): string {
  if (input <= 0) return "—";
  const whole = total / BigInt(input);
  if (whole < 10_000n) {
    const v = Number(total) / input;
    return v < 100 ? trimZeros(v.toFixed(1)) : String(Math.round(v));
  }
  return formatCount(whole);
}
