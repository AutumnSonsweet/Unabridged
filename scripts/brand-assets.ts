// Writes the icons and share cards from the mark and the pages themselves:
//
//   public/icon.svg               the 16-unit mark, following the colour scheme
//   public/apple-touch-icon.png   180 × 180, the mark on paper
//   public/og.png                 1200 × 630 card for the Chinese page
//   public/en/og.png              1200 × 630 card for the English page
//
// The cards take the name, the tagline and the sample layers from index.html
// and en/index.html, so they say what the first screen says.
//
//   node scripts/brand-assets.ts
//
// Needs Playwright's Chromium (npx playwright install chromium). The fonts are
// whatever the machine has for the page's own font stacks.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { MARK_COLORS, MARK_LARGE, markFile, markMarkup } from "../src/ui/mark.ts";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

const PAPER = "#f6f2ea";
const SURFACE = "#fffdf8";
const INK = "#1f1c17";
const MUTED = "#6b645a";
const LINE = "#e6ddcf";
const TINT = "#faf0ea";
const TINT_LINE = "#eccec5";

const SANS_ZH = `system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif`;
const SERIF_ZH = `"Songti SC", "STSong", "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "Source Han Serif CN", ${SANS_ZH}`;
const SANS_EN = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
const SERIF_EN = `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;

function markSvg(size: number): string {
  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">` +
    `<style>.f-accent{fill:${MARK_COLORS.light}}.s-accent{stroke:${MARK_COLORS.light}}</style>` +
    `${markMarkup(MARK_LARGE)}</svg>`
  );
}

interface Page {
  lang: "zh" | "en";
  file: string;
  out: string;
  url: string;
}

const PAGES: Page[] = [
  { lang: "zh", file: "index.html", out: "public/og.png", url: "autumnsonsweet.github.io/Unabridged" },
  {
    lang: "en",
    file: "en/index.html",
    out: "public/en/og.png",
    url: "autumnsonsweet.github.io/Unabridged/en",
  },
];

function pick(html: string, re: RegExp, what: string): string {
  const m = html.match(re);
  if (!m?.[1]) throw new Error(`no ${what}`);
  return m[1];
}

function card(page: Page): string {
  const html = read(page.file);
  const name = pick(html, /<span class="name" id="brand-name">(.*?)<\/span>/, "name");
  const tagline = pick(html, /<p class="lede" id="tagline">(.*?)<\/p>/, "tagline");
  const layers = pick(
    html,
    /<figure class="demo" id="demo">\s*(<div class="layers[\s\S]*?<\/div>)\s*<\/figure>/,
    "sample",
  );
  const zh = page.lang === "zh";
  const sans = zh ? SANS_ZH : SANS_EN;
  const serif = zh ? SERIF_ZH : SERIF_EN;
  return `<!doctype html><html lang="${zh ? "zh-CN" : "en"}"><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    html, body { margin: 0; }
    body { width: 1200px; height: 630px; background: ${PAPER}; color: ${INK}; font-family: ${sans};
      display: grid; grid-template-columns: 430px 1fr; gap: 48px; padding: 60px 64px; -webkit-font-smoothing: antialiased; }
    .side { display: flex; flex-direction: column; }
    .brand { display: flex; align-items: center; gap: 18px; margin: 0; font-family: ${serif};
      font-size: ${zh ? 62 : 58}px; font-weight: ${zh ? 700 : 600}; letter-spacing: ${zh ? "0.04em" : "-0.01em"}; line-height: 1.1; }
    .brand svg { flex: none; }
    .lede { margin: 28px 0 0; color: ${MUTED}; font-size: ${zh ? 30 : 29}px; line-height: 1.5; text-wrap: balance; }
    .url { margin-top: auto; color: ${MUTED}; font-size: 22px; }
    .sample { align-self: center; padding: 32px 36px; border: 1px solid ${LINE}; border-radius: 28px; background: ${SURFACE};
      box-shadow: 0 1px 2px rgba(60,40,20,.06), 0 18px 40px -16px rgba(60,40,20,.22); font-size: ${zh ? 25 : 23}px; line-height: 1.75; }
    .layer { padding: 14px 0 16px; border-top: 1px solid ${LINE}; }
    .layer:first-child { padding-top: 0; border-top: 0; }
    .layer:last-child { padding-bottom: 0; }
    .layer-head { display: flex; gap: 12px; margin: 0 0 4px; color: ${MUTED}; font-size: 17px; line-height: 1.4; }
    .layer-k { color: ${INK}; font-weight: 600; }
    .layer:last-child .layer-k { color: ${MARK_COLORS.light}; }
    .layer-text { margin: 0; }
    /* The newest layer only has to show that it goes on. */
    .layer:last-child .layer-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
    .from { border-radius: .2em; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    .from.a { background: ${TINT}; }
    .from.b { text-decoration: underline; text-decoration-color: ${TINT_LINE}; text-decoration-thickness: .12em; text-underline-offset: .32em; }
  </style></head><body>
    <div class="side">
      <h1 class="brand">${markSvg(zh ? 66 : 62)}<span>${name}</span></h1>
      <p class="lede">${tagline}</p>
      <p class="url">${page.url}</p>
    </div>
    <div class="sample">${layers}</div>
  </body></html>`;
}

function touchIcon(): string {
  // iOS rounds the corners itself; the mark keeps clear of them.
  return `<!doctype html><html><head><style>html,body{margin:0}body{width:180px;height:180px;background:${PAPER};
    display:grid;place-items:center}</style></head><body>${markSvg(132)}</body></html>`;
}

writeFileSync(new URL("public/icon.svg", root), markFile("small", "Unabridged"));

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ deviceScaleFactor: 1 });
  const tab = await ctx.newPage();

  await tab.setViewportSize({ width: 180, height: 180 });
  await tab.setContent(touchIcon());
  await tab.screenshot({ path: fileURLToPath(new URL("public/apple-touch-icon.png", root)) });

  await tab.setViewportSize({ width: 1200, height: 630 });
  for (const page of PAGES) {
    const out = new URL(page.out, root);
    mkdirSync(new URL(".", out), { recursive: true });
    await tab.setContent(card(page));
    await tab.evaluate(() => document.fonts.ready);
    const overflow = await tab.evaluate(
      () => document.body.scrollHeight > 630 || document.body.scrollWidth > 1200,
    );
    if (overflow) throw new Error(`${page.out}: the card does not fit in 1200 × 630`);
    await tab.screenshot({ path: fileURLToPath(out) });
    console.log(`wrote ${page.out}`);
  }
  console.log("wrote public/apple-touch-icon.png, public/icon.svg");
} finally {
  await browser.close();
}
