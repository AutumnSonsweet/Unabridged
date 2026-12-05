#!/usr/bin/env node
// Screenshots of a running preview build, for visual checks.
//
//   npm run build && npm run preview      (in another terminal)
//   node scripts/screenshots.mjs [outDir] [baseUrl]
//   node scripts/screenshots.mjs docs [baseUrl]    the pictures in the README
//
// The desktop page at two window sizes, light and dark, both languages, idle
// and two and five layers deep, in every view; plus the phone layout for both
// languages. ONLY=en,1440,tele keeps the shots whose name contains every
// listed part.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const outDir = process.argv[2] ?? "test-results/screenshots";
const base = process.argv[3] ?? "http://localhost:5174/Unabridged/";
const only = (process.env.ONLY ?? "").split(",").filter(Boolean);
mkdirSync(outDir, { recursive: true });

const LANGS = {
  zh: { path: "", locale: "zh-CN", q: "我错了", ready: "展开" },
  en: { path: "en/", locale: "en-US", q: "I'm sorry", ready: "Expand" },
};
const DESKTOP = [
  { name: "1440", width: 1440, height: 900 },
  { name: "1920", width: 1920, height: 1080 },
];
const SCHEMES = ["light", "dark"];
const DEPTHS = [2, 5];
const VIEWS = ["tele", "layers"];

const wanted = (name) => only.every((part) => name.split("-").includes(part));

async function shoot(page, url, depth, path, errors) {
  await page.goto(url);
  if (depth === null) {
    await page.locator("#go:not([disabled])").waitFor({ timeout: 30_000 });
  } else {
    await page.locator("#s-depth", { hasText: new RegExp(`^${depth}$`) }).waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () =>
        !document.body.classList.contains("arriving") && document.getElementById("wall")?.childElementCount,
      null,
      { timeout: 30_000 },
    );
  }
  await page.waitForTimeout(900);
  await page.screenshot({ path });
  const nodes = await page.evaluate(() => document.querySelectorAll("#wall *").length);
  console.log(path, `wall ${nodes} elements`, errors.length ? `errors: ${errors.join(" | ")}` : "");
  errors.length = 0;
}

/** The README pictures: each language three layers deep on a desktop. */
async function docs(browser) {
  for (const [lang, L] of Object.entries(LANGS)) {
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: L.locale });
    const url = `${base}${L.path}#q=${encodeURIComponent(L.q)}&d=3`;
    await shoot(await desk.newPage(), url, 3, `docs/${lang}-desktop.png`, []);
    await desk.close();
  }
}

const browser = await chromium.launch();
if (process.argv[2] === "docs") {
  try {
    await docs(browser);
  } finally {
    await browser.close();
  }
  process.exit(0);
}
try {
  for (const [lang, L] of Object.entries(LANGS)) {
    const hash = (d) => `#q=${encodeURIComponent(L.q)}&d=${d}`;
    for (const scheme of SCHEMES) {
      // Desktop: every layout
      for (const size of DESKTOP) {
        const names = [`desktop-${size.name}-${scheme}-${lang}-idle`];
        for (const d of DEPTHS)
          for (const v of VIEWS) names.push(`desktop-${size.name}-${scheme}-${lang}-${v}-d${d}`);
        if (!names.some(wanted)) continue;
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          colorScheme: scheme,
          locale: L.locale,
        });
        const page = await context.newPage();
        const errors = [];
        page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
        page.on("pageerror", (e) => errors.push(String(e)));
        const url = `${base}${L.path}`;
        const idle = `desktop-${size.name}-${scheme}-${lang}-idle`;
        if (wanted(idle)) await shoot(page, url, null, join(outDir, `${idle}.png`), errors);
        for (const d of DEPTHS) {
          for (const v of VIEWS) {
            const name = `desktop-${size.name}-${scheme}-${lang}-${v}-d${d}`;
            if (wanted(name))
              await shoot(page, `${url}?view=${v}${hash(d)}`, d, join(outDir, `${name}.png`), errors);
          }
        }
        await context.close();
      }
      // Phone
      const phone = [`mobile-390-${scheme}-${lang}-idle`, `mobile-390-${scheme}-${lang}-d2`];
      if (!phone.some(wanted)) continue;
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: scheme,
        locale: L.locale,
      });
      const page = await context.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      const url = `${base}${L.path}`;
      if (wanted(phone[0])) await shoot(page, url, null, join(outDir, `${phone[0]}.png`), errors);
      if (wanted(phone[1])) await shoot(page, `${url}${hash(2)}`, 2, join(outDir, `${phone[1]}.png`), errors);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
