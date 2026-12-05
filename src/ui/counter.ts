// Rolls a number display from its old value to a new one, on a log scale so
// that 10³ → 10⁴⁰ still looks like counting rather than a jump.

import { reducedMotion } from "./dom.ts";

function log10(n: bigint): number {
  if (n <= 0n) return 0;
  const s = n.toString();
  const head = Number(s.slice(0, 15));
  return Math.log10(head) + (s.length - Math.min(15, s.length));
}

function fromLog10(l: number): bigint {
  if (l <= 0) return 1n;
  if (l < 15) return BigInt(Math.round(10 ** l));
  const whole = Math.floor(l);
  const mantissa = BigInt(Math.round(10 ** (l - whole + 14)));
  return mantissa * 10n ** BigInt(whole - 14);
}

const timers = new WeakMap<HTMLElement, number>();

export function rollTo(
  el: HTMLElement,
  from: bigint,
  to: bigint,
  format: (n: bigint) => string,
  duration = 650,
): void {
  const pending = timers.get(el);
  if (pending !== undefined) cancelAnimationFrame(pending);
  if (from === to || reducedMotion() || to < from) {
    el.textContent = format(to);
    return;
  }
  const a = log10(from > 0n ? from : 1n);
  const b = log10(to);
  const start = performance.now();
  const step = (now: number): void => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    if (t >= 1) {
      el.textContent = format(to);
      timers.delete(el);
      return;
    }
    let v = fromLog10(a + (b - a) * eased);
    if (v > to) v = to;
    if (v < from) v = from;
    el.textContent = format(v);
    timers.set(el, requestAnimationFrame(step));
  };
  timers.set(el, requestAnimationFrame(step));
}
