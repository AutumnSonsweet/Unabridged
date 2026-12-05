// The loop share image: a circle line whose stops are the words a definition
// leads through. 甜 is "味道像糖或蜜的", 糖 is "……甜菜……", and the train is back at 甜.

import type { CycleView, LoopStep } from "../protocol.ts";
import type { Locale } from "./locale.ts";
import { ACCENT, drawMark, INK, MUTED, NO_LINE_START, PAPER, TINT } from "./share.ts";

export interface Loop {
  /** First and last are the same word. */
  path: string[];
  steps: LoopStep[];
}

/** The loop of a word that has one, with every step found again. */
export function loopOf(c: CycleView): Loop | null {
  if (!c.path || !c.steps || c.steps.length !== c.path.length - 1) return null;
  return { path: c.path, steps: c.steps };
}

const W = 1080;
const H = 1350;
const PAD = 80;
/** The body sits between the header and the footer. */
const BODY_BOTTOM = 1180;
const HL_BG = TINT[2] as string;

interface Piece {
  text: string;
  /** The word that leads on to the next step */
  hl?: boolean;
  /** A headword */
  head?: boolean;
  muted?: boolean;
}

interface Placed {
  text: string;
  x: number;
  w: number;
  piece: Piece;
}

type Font = (p: Piece) => string;

/** Characters for Chinese, words and spaces for English; marked words stay whole. */
function units(pieces: Piece[], words: boolean): { text: string; piece: Piece }[] {
  const out: { text: string; piece: Piece }[] = [];
  for (const piece of pieces) {
    if (piece.head || piece.hl) out.push({ text: piece.text, piece });
    else if (words) {
      for (const s of piece.text.split(/( )/)) if (s !== "") out.push({ text: s, piece });
    } else for (const ch of piece.text) out.push({ text: ch, piece });
  }
  return out;
}

function wrap(
  ctx: CanvasRenderingContext2D,
  pieces: Piece[],
  font: Font,
  maxW: number,
  words: boolean,
): Placed[][] {
  const lines: Placed[][] = [];
  let line: Placed[] = [];
  let x = 0;
  for (const u of units(pieces, words)) {
    ctx.font = font(u.piece);
    const w = ctx.measureText(u.text).width;
    if (x + w > maxW && line.length > 0 && !NO_LINE_START.includes(u.text)) {
      lines.push(line);
      line = [];
      x = 0;
      if (u.text === " ") continue;
    }
    line.push({ text: u.text, x, w, piece: u.piece });
    x += w;
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

/** Keeps the first `max` lines, ending the last one with an ellipsis that fits. */
function clamp(
  ctx: CanvasRenderingContext2D,
  lines: Placed[][],
  max: number,
  font: Font,
  maxW: number,
  ellipsis: string,
): Placed[][] {
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  const last = [...(kept[max - 1] as Placed[])];
  const piece: Piece = { text: ellipsis };
  ctx.font = font(piece);
  const ew = ctx.measureText(ellipsis).width;
  while (last.length > 1) {
    const end = last[last.length - 1] as Placed;
    if (end.x + end.w + ew <= maxW && !end.piece.hl && end.text !== " ") break;
    if (end.piece.hl && end.x + end.w + ew <= maxW) break;
    last.pop();
  }
  const end = last[last.length - 1] as Placed;
  last.push({ text: ellipsis, x: end.x + end.w, w: ew, piece });
  kept[max - 1] = last;
  return kept;
}

const TRAILING = /[，、；：,;:\s]+$/u;

/**
 * The definition cut to about `budget` units around the word that leads on,
 * with the word marked: most of the room goes after it, as a reader expects.
 */
export function excerpt(step: LoopStep, budget: number, words: boolean, ellipsis: string): Piece[] {
  const { definition: d, mark } = step;
  // English keeps each space with the word it sits next to, on the side away from the mark.
  const before = words ? (d.slice(0, mark[0]).match(/\S+\s*|\s+/g) ?? []) : Array.from(d.slice(0, mark[0]));
  const after = words ? (d.slice(mark[1]).match(/\s*\S+|\s+/g) ?? []) : Array.from(d.slice(mark[1]));
  const room = Math.max(0, budget - 1);
  // A short lead-in stays whole; a long one gives most of the room to what follows.
  const keepBefore =
    before.length <= Math.ceil(room / 2)
      ? before.length
      : Math.min(before.length, Math.max(Math.floor(room * 0.35), room - after.length));
  const keepAfter = Math.min(after.length, room - keepBefore);
  let pre = before.slice(before.length - keepBefore).join("");
  let post = after.slice(0, keepAfter).join("");
  if (keepBefore < before.length) pre = `${ellipsis}${pre.trimStart()}`;
  if (keepAfter < after.length) post = `${post.replace(TRAILING, "")}${ellipsis}`;
  return [{ text: pre }, { text: d.slice(mark[0], mark[1]), hl: true }, { text: post }].filter(
    (p) => p.text !== "",
  );
}

function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: Placed[][],
  x0: number,
  y0: number,
  lh: number,
  font: Font,
  color: (p: Piece) => string,
  size: (p: Piece) => number,
): number {
  let y = y0;
  for (const line of lines) {
    for (const it of line) {
      ctx.font = font(it.piece);
      if (it.piece.hl) {
        const s = size(it.piece);
        ctx.fillStyle = HL_BG;
        ctx.fillRect(x0 + it.x - 2, y - s * 0.95, it.w + 4, s * 1.3);
      }
      ctx.fillStyle = color(it.piece);
      ctx.fillText(it.text, x0 + it.x, y);
    }
    y += lh;
  }
  return y - lh;
}

/** Largest size from `max` down that keeps `text` within `width`. */
function fitSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: (s: number) => string,
  max: number,
  width: number,
  min = 20,
) {
  let s = max;
  ctx.font = font(s);
  while (ctx.measureText(text).width > width && s > min) {
    s -= 2;
    ctx.font = font(s);
  }
  return s;
}

function frame(ctx: CanvasRenderingContext2D, locale: Locale): void {
  const { image, name } = locale.t;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  drawMark(ctx, PAD, 70, 60);
  ctx.fillStyle = INK;
  ctx.textBaseline = "middle";
  ctx.font = `700 40px ${image.serif}`;
  ctx.fillText(name, PAD + 80, 101);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = MUTED;
  ctx.font = `400 26px ${image.sans}`;
  ctx.fillText(`autumnsonsweet.github.io/Unabridged${locale.lang === "en" ? "/en" : ""}`, PAD, 1236);
  ctx.font = `400 22px ${image.sans}`;
  ctx.fillText(image.footer, PAD, 1276);
  ctx.fillText("creativecommons.org/licenses/by-sa/4.0", PAD, 1308);
}

/** The word, big, and a line under it. */
function title(ctx: CanvasRenderingContext2D, locale: Locale, word: string, lede: string): void {
  const { serif, sans } = locale.t.image;
  ctx.fillStyle = ACCENT;
  fitSize(ctx, word, (s) => `700 ${s}px ${serif}`, 104, W - PAD * 2, 40);
  ctx.fillText(word, PAD, 262);
  ctx.fillStyle = MUTED;
  fitSize(ctx, lede, (s) => `400 ${s}px ${sans}`, 30, W - PAD * 2, 20);
  ctx.fillText(lede, PAD, 318);
}

/** Rough units per line, for the excerpt budget before measuring. */
function perLine(width: number, size: number, words: boolean): number {
  return Math.max(4, Math.floor(words ? width / (size * 2.9) : width / size));
}

/** The track, every word a stop, and below it why each stop leads to the next. */
function line(ctx: CanvasRenderingContext2D, loop: Loop, locale: Locale): void {
  const { image } = locale.t;
  const n = loop.steps.length;
  const start = loop.path[0] as string;
  title(ctx, locale, start, image.lineLede(start, n));

  const cx = W / 2;
  const cy = 664;
  const R = 180;
  // The track
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  const angle = (i: number) => -Math.PI / 2 + (i * Math.PI * 2) / n;
  // Which way the train goes: a chevron halfway between stops.
  for (let i = 0; i < n; i++) {
    const a = angle(i) + Math.PI / n;
    const x = cx + R * Math.cos(a);
    const y = cy + R * Math.sin(a);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + Math.PI / 2);
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(-7, -9);
    ctx.lineTo(4, 0);
    ctx.lineTo(-7, 9);
    ctx.stroke();
    ctx.restore();
  }

  // Stops and their names
  for (let i = 0; i < n; i++) {
    const a = angle(i);
    const x = cx + R * Math.cos(a);
    const y = cy + R * Math.sin(a);
    const first = i === 0;
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(x, y, first ? 24 : 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (first) {
      ctx.fillStyle = ACCENT;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();
    }

    const word = loop.path[i] as string;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const lx = cx + (R + 46) * cos;
    const ly = cy + (R + 46) * sin;
    ctx.textAlign = Math.abs(cos) < 0.3 ? "center" : cos > 0 ? "left" : "right";
    ctx.textBaseline = Math.abs(sin) < 0.3 ? "middle" : sin > 0 ? "top" : "alphabetic";
    const room = ctx.textAlign === "center" ? 360 : cos > 0 ? W - 40 - lx : lx - 40;
    ctx.fillStyle = first ? ACCENT : INK;
    fitSize(ctx, word, (s) => `700 ${s}px ${image.serif}`, first ? 46 : 38, room, 20);
    ctx.fillText(word, lx, ly);
    if (first) {
      ctx.fillStyle = MUTED;
      ctx.font = `400 22px ${image.sans}`;
      ctx.fillText(image.lineStart, lx, ly - 58);
    }
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Between stops: why each one leads to the next, one line each.
  const size = n <= 4 ? 30 : 24;
  const lh = Math.round(size * 1.6);
  const top = 1000;
  const fits = Math.floor((BODY_BOTTOM - top) / lh) + 1;
  const width = W - PAD * 2;
  const font: Font = (p) =>
    p.head ? `700 ${size}px ${image.serif}` : `${p.hl ? 700 : 400} ${size}px ${image.sans}`;
  let y = top;
  for (let i = 0; i < n; i++) {
    if (i === fits - 1 && n > fits) {
      ctx.fillStyle = MUTED;
      ctx.font = font({ text: "" });
      ctx.fillText(image.ellipsis, PAD, y);
      break;
    }
    const head = `${loop.path[i]} → ${loop.path[i + 1]}`;
    const budget = perLine(width, size, image.wordWrap) - (image.wordWrap ? 4 : Array.from(head).length + 2);
    const pieces: Piece[] = [
      { text: head, head: true },
      { text: image.wordWrap ? "  " : "　" },
      ...excerpt(loop.steps[i] as LoopStep, budget, image.wordWrap, image.ellipsis),
    ];
    const lines = clamp(ctx, wrap(ctx, pieces, font, width, image.wordWrap), 1, font, width, image.ellipsis);
    drawLines(
      ctx,
      lines,
      PAD,
      y,
      lh,
      font,
      (p) => (p.head ? INK : p.hl ? ACCENT : MUTED),
      () => size,
    );
    y += lh;
  }
}

/** Draws the loop card and returns it as a PNG data URL. */
export function drawLoopImage(loop: Loop, locale: Locale): string {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  frame(ctx, locale);
  line(ctx, loop, locale);
  return canvas.toDataURL("image/png");
}
