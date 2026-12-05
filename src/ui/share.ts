// The share image.

import type { ViewId } from "../protocol.ts";
import type { Locale } from "./locale.ts";
import { MARK_LARGE } from "./mark.ts";
import type { Para, Run } from "./views/view.ts";

export const SITE = "https://autumnsonsweet.github.io/Unabridged/";

export interface ImageInput {
  sentence: string;
  view: ViewId;
  /** The depth the stats bar shows */
  depth: number;
  total: bigint;
  inputLength: number;
  /** The start of the view, as the view styles it */
  excerpt: Para[];
}

export const PAPER = "#f6f2ea";
export const CARD = "#fffdf8";
export const INK = "#1f1c17";
export const MUTED = "#6b645a";
export const ACCENT = "#b4432c";
export const TINT = ["#faf2ec", "#f8eae4", "#f4e2da", "#f1dad1", "#edd1c8", "#eac9bf"];

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws the mark from its 64-unit shapes at (x, y), `size` pixels square. */
export function drawMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color = ACCENT,
): void {
  if (typeof Path2D !== "function") return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 64, size / 64);
  for (const s of MARK_LARGE) {
    const path = new Path2D(s.d);
    if (s.w === undefined) {
      ctx.fillStyle = color;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = s.w;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

/** Characters that should not begin a line (a short kinsoku list). */
export const NO_LINE_START = "）〕」』”’，。、；：！？…)]";

interface Unit {
  text: string;
  run: Run;
}

/** Splits runs into drawable units: characters for Chinese, words and spaces for English. */
function units(runs: Run[], words: boolean): Unit[] {
  const out: Unit[] = [];
  for (const run of runs) {
    if (!words || run.sup) {
      if (run.sup) out.push({ text: run.text, run });
      else for (const ch of run.text) if (ch !== "\n") out.push({ text: ch, run });
      continue;
    }
    // A space ends a word; the space itself is a unit, so a line can end there.
    for (const piece of run.text.split(/( )/)) if (piece !== "") out.push({ text: piece, run });
  }
  return out;
}

/** Draws the share card and returns it as a PNG data URL (data URLs survive WeChat's long-press save). */
export function drawShareImage(input: ImageInput, locale: Locale): string {
  const { image, name } = locale.t;
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);

  // Mark and name
  const pad = 80;
  drawMark(ctx, pad, 70, 60);
  ctx.fillStyle = INK;
  ctx.textBaseline = "middle";
  ctx.font = `700 40px ${image.serif}`;
  ctx.fillText(name, pad + 80, 101);

  // Sentence
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = ACCENT;
  let size = 104;
  ctx.font = `700 ${size}px ${image.serif}`;
  while (ctx.measureText(input.sentence).width > W - pad * 2 && size > 40) {
    size -= 4;
    ctx.font = `700 ${size}px ${image.serif}`;
  }
  ctx.fillText(input.sentence, pad, 262);

  // What the view is
  ctx.fillStyle = MUTED;
  ctx.font = `400 30px ${image.sans}`;
  ctx.fillText(locale.t.caption(input.view, input.depth), pad, 318);

  // Numbers
  const values = [
    String(input.depth),
    locale.t.count(input.total),
    locale.t.ratio(input.total, input.inputLength),
  ];
  const labels = [image.labels[0], locale.t.countLabel[input.view], image.labels[2]];
  const cellW = (W - pad * 2) / 3;
  labels.forEach((label, i) => {
    const x = pad + i * cellW;
    ctx.fillStyle = MUTED;
    ctx.font = `400 26px ${image.sans}`;
    ctx.fillText(label, x, 384);
    ctx.fillStyle = INK;
    const value = values[i] as string;
    let vs = 52;
    ctx.font = `700 ${vs}px ${image.sans}`;
    while (ctx.measureText(value).width > cellW - 20 && vs > 22) {
      vs -= 2;
      ctx.font = `700 ${vs}px ${image.sans}`;
    }
    ctx.fillText(value, x, 444);
  });

  // The start of the view, on a card
  const cardX = pad - 24;
  const cardY = 490;
  const cardW = W - (pad - 24) * 2;
  const cardH = 690;
  ctx.fillStyle = CARD;
  roundRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fill();
  ctx.save();
  roundRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.clip();

  const base = 30;
  const maxX = W - pad;
  let y = cardY + 34;
  for (const para of input.excerpt) {
    const fs = Math.round(base * (para.scale ?? 1));
    const lh = Math.round(fs * 1.8);
    const left = pad + Math.round((para.indent ?? 0) * base);
    let x = left;
    y += lh;
    if (y > cardY + cardH + lh) break;
    for (const u of units(para.runs, image.wordWrap)) {
      const usize = u.run.sup ? Math.round(fs * 0.6) : fs;
      ctx.font = `${u.run.strong ? 700 : 400} ${usize}px ${image.sans}`;
      const w = ctx.measureText(u.text).width + (u.run.sup ? 4 : 0);
      // Closing punctuation never starts a line; it may hang past the margin.
      if (x + w > maxX && x > left && !NO_LINE_START.includes(u.text)) {
        x = left;
        y += lh;
        if (y > cardY + cardH + lh) break;
        if (u.text === " ") continue;
      }
      if (u.run.tint) {
        ctx.fillStyle = TINT[u.run.tint - 1] as string;
        ctx.fillRect(x, y - fs + 2, w + 0.6, fs + 12);
      }
      ctx.fillStyle = u.run.strong ? ACCENT : u.run.muted ? MUTED : INK;
      ctx.fillText(u.text, x + (u.run.sup ? 1 : 0), u.run.sup ? y - fs * 0.45 : y);
      x += w;
    }
  }
  const fade = ctx.createLinearGradient(0, cardY + cardH - 220, 0, cardY + cardH);
  fade.addColorStop(0, "rgba(255,253,248,0)");
  fade.addColorStop(1, "rgba(255,253,248,1)");
  ctx.fillStyle = fade;
  ctx.fillRect(cardX, cardY + cardH - 220, cardW, 220);
  ctx.restore();

  // Footer
  ctx.fillStyle = MUTED;
  ctx.font = `400 26px ${image.sans}`;
  ctx.fillText(`autumnsonsweet.github.io/Unabridged${locale.lang === "en" ? "/en" : ""}`, pad, 1236);
  ctx.font = `400 22px ${image.sans}`;
  ctx.fillText(image.footer, pad, 1276);
  // The image travels without the page, so it carries the licence's address itself.
  ctx.fillText("creativecommons.org/licenses/by-sa/4.0", pad, 1308);

  return canvas.toDataURL("image/png");
}
