// Measures the performance budgets against a running preview build, for both
// pages and every view:
//
//   npm run build && npx vite preview --port 5174 --strictPort
//   node scripts/perf.mjs [cpuSlowdown=4] [reduce] [views=tele,layers]
//
// Budgets, checked on the throttled run, which stands in for a mid-range
// phone: first-screen JS under 30 KB gzipped, dictionary parse under 400 ms,
// the exact count for 20 layers under 50 ms, one render under 100 ms, at most
// 20 000 nodes in the text. Count and render are the median of five steps from
// layer 19 to 20; the first render after loading is printed alongside.
//
// CPU throttling goes through the Chrome DevTools Protocol and applies to the
// page and, in current Chromium, its dedicated worker as well.

import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const URL_BASE = "http://localhost:5174/Unabridged/";
const slowdown = Number(process.argv[2] ?? 4);
const reducedMotion = process.argv[3] === "reduce" ? "reduce" : "no-preference";
const VIEWS = (process.argv[4] ?? "tele,layers").split(",");
const BUDGET = { firstScreenJsGzip: 30 * 1024, parseMs: 400, countMs: 50, renderMs: 100, nodes: 20_000 };
const failures = [];

const PAGES = [
  { lang: "zh", path: "", html: "index.html", q: "我错了", worker: /^entry-zh-.*\.js$/ },
  { lang: "en", path: "en/", html: "en/index.html", q: "I'm sorry", worker: /^entry-en-.*\.js$/ },
];

const dist = new globalThis.URL("../dist/", import.meta.url);
const gz = (rel) => gzipSync(readFileSync(new globalThis.URL(rel, dist)), { level: 9 }).length;

function bytes(p) {
  const html = readFileSync(new globalThis.URL(p.html, dist), "utf8");
  const assets = [...html.matchAll(/(?:src|href)="\/Unabridged\/(assets\/[^"]+\.(?:js|css))"/g)].map(
    (m) => m[1],
  );
  const all = readdirSync(new globalThis.URL("assets/", dist));
  return {
    firstScreenJsGzip: assets.filter((a) => a.endsWith(".js")).reduce((n, a) => n + gz(a), 0),
    cssGzip: assets.filter((a) => a.endsWith(".css")).reduce((n, a) => n + gz(a), 0),
    htmlGzip: gzipSync(html, { level: 9 }).length,
    workerJsGzip: all.filter((f) => p.worker.test(f)).reduce((n, f) => n + gz(`assets/${f}`), 0),
  };
}

/** A shared link shows placeholders first; wait for the real wall. */
function settled(page) {
  return page.waitForFunction(
    () => !document.body.classList.contains("arriving") && document.getElementById("wall")?.dataset.workerMs,
    null,
    { timeout: 120_000 },
  );
}

async function measure(browser, p, view, rate) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    reducedMotion,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  const rows = {};
  // Cold: the link asks for depth 20 before the dictionary has loaded.
  await page.goto(`${URL_BASE}${p.path}?view=${view}#q=${encodeURIComponent(p.q)}&d=20`);
  await settled(page);
  rows.dictLoadParseMs = await page.evaluate(() => document.documentElement.dataset.dictMs);
  rows.depth20Cold = await page.locator("#wall").evaluate((el) => ({
    workerLengthRenderMs: el.dataset.workerMs,
    domBuildMs: el.dataset.renderMs,
  }));

  // Warm: step down and up again, timing click → painted.
  const step = (id, want) =>
    page.evaluate(
      ([id, want]) =>
        new Promise((resolve) => {
          const t0 = performance.now();
          const depth = document.getElementById("s-depth");
          const wall = document.getElementById("wall");
          const obs = new MutationObserver(() => {
            if (depth?.textContent !== want || !wall?.dataset.workerMs) return;
            if (wall.dataset.seen === want) return;
            wall.dataset.seen = want;
            obs.disconnect();
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                resolve({
                  clickToPaintMs: (performance.now() - t0).toFixed(1),
                  workerLengthRenderMs: wall.dataset.workerMs,
                  domBuildMs: wall.dataset.renderMs,
                }),
              ),
            );
          });
          obs.observe(wall, { childList: true, attributes: true, attributeFilter: ["data-worker-ms"] });
          document.getElementById(id)?.click();
        }),
      [id, want],
    );
  // Five rounds, judged on the median: one sample on a busy machine says little.
  const warm = [];
  for (let i = 0; i < 5; i++) {
    await step("less", "19");
    warm.push(await step("more", "20"));
  }
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  rows.depth20Warm = {
    clickToPaintMs: median(warm.map((w) => Number(w.clickToPaintMs))),
    countMs: median(warm.map((w) => Number(String(w.workerLengthRenderMs).split("/")[0]))),
    domBuildMs: median(warm.map((w) => Number(w.domBuildMs))),
  };

  rows.wallNodes = await page.locator("#wall").evaluate((el) => {
    let n = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ALL);
    while (walker.nextNode()) n++;
    return n;
  });
  rows.documentElements = await page.evaluate(() => document.getElementsByTagName("*").length);

  await page.goto("about:blank");
  await page.goto(`${URL_BASE}${p.path}?view=${view}#q=${encodeURIComponent(p.q)}&d=99`);
  await settled(page);
  rows.depth99Cold = await page.locator("#wall").evaluate((el) => el.dataset.workerMs);
  rows.consoleErrors = errors.length;
  await context.close();

  // dictMs is "load/parse", workerMs "length/render", in ms.
  const parse = Number(String(rows.dictLoadParseMs).split("/")[1]);
  const count = rows.depth20Warm.countMs;
  const render = rows.depth20Warm.domBuildMs;
  const cold = Number(rows.depth20Cold.domBuildMs);
  const row = { parseMs: parse, countMs: count, renderMs: render, nodes: rows.wallNodes };
  for (const [key, value] of Object.entries(row)) {
    if (!(value < BUDGET[key] || (key === "nodes" && value === BUDGET.nodes))) {
      failures.push(`${p.lang} ${view} ${key} ${value} over ${BUDGET[key]}`);
    }
  }
  if (rows.consoleErrors) failures.push(`${p.lang} ${view}: ${rows.consoleErrors} console errors`);
  console.log(
    `${p.lang} ${view.padEnd(8)} parse ${parse} ms, 20-layer count ${count} ms, render ${render} ms, ` +
      `(first ${cold} ms), click to paint ${rows.depth20Warm.clickToPaintMs} ms, ${rows.wallNodes} nodes, ` +
      `depth 99 worker ${rows.depth99Cold} ms`,
  );
}

const browser = await chromium.launch();
try {
  for (const p of PAGES) {
    const b = bytes(p);
    console.log(`\n${p.lang} bytes`, JSON.stringify(b));
    if (b.firstScreenJsGzip >= BUDGET.firstScreenJsGzip)
      failures.push(`${p.lang} first-screen JS ${b.firstScreenJsGzip} B`);
    console.log(`CPU x${slowdown}`);
    for (const view of VIEWS) await measure(browser, p, view, slowdown);
  }
} finally {
  await browser.close();
}
console.log(failures.length ? `\nover budget:\n  ${failures.join("\n  ")}` : "\nall within budget");
process.exitCode = failures.length ? 1 : 0;
