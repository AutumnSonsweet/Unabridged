// UI audit: drives the built site through every view, screen size, colour
// scheme, language and depth, clicks every kind of control, and lists what is
// wrong. It checks that
//
//   - nothing lies over the text on a desktop layout (word entries, toasts,
//     sticky bars), and the word or control just clicked is not covered;
//   - on a phone, the bottom sheet leaves the tapped word in view above it;
//   - the page never scrolls sideways and no control or number is cut off;
//   - every kind of control shows a focus ring when reached by keyboard, and is
//     not hidden under a sticky bar when it gets focus;
//   - Esc closes whatever was opened, and back closes the phone sheet;
//   - switching between the two displays keeps the sentence and the depth
//     and leaves the page where it was;
//   - copying and downloading the whole text work, or say why not;
//   - hidden things do not catch clicks, and the console stays clean.
//
//   node scripts/audit.mjs [--base URL] [--shots DIR] [--report FILE]
//                          [--only text] [--jobs N]
//
// It is heavy (a browser per case): run it alone, ideally at low priority
// (Windows: start /belownormal /b /wait node scripts/audit.mjs).
//
// --base    the site, default http://localhost:5174/Unabridged/ (npm run build && npm run preview)
// --shots   also save screenshots at depth 3 after clicking a word in the
//           sentence (-word) and in the text (-wall), named like
//           1440x900-light-zh-layers-wall.png, and one of the toast after
//           copying the whole text (-copy)
// --report  write the problems as JSON
// --only    run only the cases whose name contains this, e.g. "390x844" or "tele"
// --jobs    cases at a time, default 1
//
// In the dark scheme only the layout and focus rings are checked at every
// depth (plus the screenshot clicks): the clicks themselves do not depend on
// colours and are made in the light scheme. Exits with 1 if anything is wrong.

import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = opt("base", "http://localhost:5174/Unabridged/");
const SHOTS = opt("shots", "");
const REPORT = opt("report", "");
const ONLY = opt("only", "");
const JOBS = Number(opt("jobs", "1"));

const VIEWS = ["tele", "layers"];
/** The telescopic display is the default and needs nothing in the address. */
const query = (view) => (view === "tele" ? "" : `?view=${view}`);
const VIEWPORTS = [
  [390, 844],
  [360, 740],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1920, 1080],
  [2560, 1440],
];
const SCHEMES = ["light", "dark"];
const DEPTHS = [1, 3, 6];
const LANGS = {
  zh: { path: "", q: "我错了", locale: "zh-CN" },
  en: { path: "en/", q: "I'm sorry", locale: "en-US" },
};
/** Screenshots only where there is a "before" to compare with. */
const SHOT_DARK = new Set([1440, 390]);

const problems = new Map();
function report(kind, detail, where) {
  const key = `${kind}: ${detail}`;
  const p = problems.get(key) ?? { kind, detail, where: [] };
  p.where.push(where);
  problems.set(key, p);
}

// ---- checks that run inside the page ----

/** Everything wrong with the page as it stands. `desktop`: the rail layout. */
function inspect({ desktop }) {
  const out = [];
  const W = window.innerWidth;
  const H = window.innerHeight;
  const name = (el) =>
    `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${
      typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : ""
    }`;
  const shown = (el) => {
    if (el.closest("[hidden]")) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const meets = (a, b) =>
    a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

  if (document.documentElement.scrollWidth > W + 1) {
    out.push([
      "sideways scroll",
      `page is ${document.documentElement.scrollWidth}px wide in a ${W}px window`,
    ]);
  }

  // The desktop layout fits the window; only the rail and the text scroll.
  if (desktop && document.documentElement.scrollHeight > H + 1) {
    out.push(["page scrolls on desktop", `${document.documentElement.scrollHeight}px in a ${H}px window`]);
  }

  // Boxes that scroll sideways (text should wrap instead).
  for (const el of document.querySelectorAll("#wall-box, #rail, .dock, .sheet-card")) {
    if (!shown(el) || getComputedStyle(el).overflowX === "visible") continue;
    if (el.scrollLeft > 0 || el.scrollWidth > el.clientWidth + 1) {
      out.push([
        "box scrolls sideways",
        `${name(el)} ${el.scrollWidth}/${el.clientWidth} at ${el.scrollLeft}`,
      ]);
    }
  }

  // Controls and numbers cut off, sideways or by their box.
  for (const el of document.querySelectorAll("button, a[href], input, .stat dd")) {
    if (!shown(el)) continue;
    const inText = el.closest("#wall");
    const r = el.getBoundingClientRect();
    if (!inText && (r.left < -1 || r.right > W + 1)) out.push(["off screen", name(el)]);
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
      const pr = p.getBoundingClientRect();
      if (r.left < pr.left - 1 || r.right > pr.right + 1)
        out.push(["cut off sideways", `${name(el)} in ${name(p)}`]);
      break;
    }
    if (!inText && el.tagName !== "INPUT" && el.scrollWidth > el.clientWidth + 1) {
      out.push(["text overflows its box", `${name(el)} "${(el.textContent ?? "").trim().slice(0, 30)}"`]);
    }
  }

  // Nothing on top of the text on a desktop layout.
  const box = document.getElementById("wall-box");
  if (desktop && box && shown(box)) {
    const R = box.getBoundingClientRect();
    for (const el of document.body.querySelectorAll("*")) {
      if (box.contains(el) || el.contains(box) || el.classList.contains("sr-only")) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" && cs.position !== "absolute" && cs.position !== "sticky") continue;
      if (!shown(el) || Number(cs.opacity) === 0) continue;
      if (meets(el.getBoundingClientRect(), R)) out.push(["lies over the text", name(el)]);
    }
    // The middle of the text is the text, not something hidden or see-through.
    const hit = document.elementFromPoint(R.left + R.width / 2, R.top + R.height / 2);
    if (!hit || !box.contains(hit)) out.push(["text not on top", hit ? name(hit) : "nothing"]);
  }
  // A toast never sits on the word's entry.
  const toast = document.getElementById("toast");
  const dock = document.getElementById("dock");
  if (
    toast?.classList.contains("show") &&
    dock &&
    shown(dock) &&
    meets(toast.getBoundingClientRect(), dock.getBoundingClientRect())
  ) {
    out.push(["toast covers the entry", ""]);
  }

  // Before a result: the sample is what a click lands on.
  const demo = document.getElementById("demo");
  if (demo && shown(demo)) {
    const R = demo.getBoundingClientRect();
    const x = R.left + R.width / 2;
    const y = Math.min(R.top + R.height / 2, H - 10);
    const hit = document.elementFromPoint(x, y);
    if (hit && !demo.contains(hit)) out.push(["sample covered", name(hit)]);
  }
  if (/undefined|NaN/.test(document.body.textContent ?? ""))
    out.push(["broken text", "undefined or NaN on the page"]);
  return out;
}

/** Whether an element (or the highlighted word, el = null) can be seen and is on top at its centre. */
function onTop(sel) {
  let r;
  let el = null;
  if (sel === "word") {
    const hl = CSS.highlights?.get("word");
    const range = hl ? [...hl][0] : null;
    if (!range) return "no highlighted word";
    r = range.getBoundingClientRect();
    el = range.startContainer.parentElement;
  } else {
    el = typeof sel === "string" ? document.querySelector(sel) : sel;
    if (!el) return `${sel} missing`;
    r = el.getBoundingClientRect();
  }
  const x = r.left + Math.min(r.width / 2, 12);
  // Its first line: a long note only has to start on screen.
  const y = r.top + Math.min(r.height / 2, 12);
  if (y < 0 || y > window.innerHeight || x < 0 || x > window.innerWidth)
    return `off screen at ${Math.round(x)},${Math.round(y)}`;
  const hit = document.elementFromPoint(x, y);
  if (!hit) return "nothing at its place";
  if (el.contains(hit) || hit.contains(el)) return "";
  const n = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}.${String(e.className).split(" ")[0]}`;
  return `covered by ${n(hit)}`;
}

/** Focus ring check for the focused element. */
function focusState() {
  const el = document.activeElement;
  if (!el || el === document.body) return { ok: false, why: "nothing focused" };
  const cs = getComputedStyle(el);
  const ring =
    (cs.outlineStyle !== "none" && Number.parseFloat(cs.outlineWidth) > 0) ||
    (cs.boxShadow && cs.boxShadow !== "none");
  const visible = el.matches(":focus-visible");
  return { ok: ring && visible, why: ring ? (visible ? "" : "not :focus-visible") : "no ring" };
}

// ---- driving the page ----

async function waitResult(page, depth) {
  await page.waitForFunction(
    (d) => {
      const s = document.getElementById("s-depth");
      const wall = document.getElementById("wall");
      return (
        s?.textContent === String(d) &&
        !document.body.classList.contains("arriving") &&
        wall &&
        wall.childElementCount > 0 &&
        new RegExp(`[#&]d=${d}(&|$)`).test(location.hash)
      );
    },
    depth,
    { timeout: 30_000 },
  );
  // Let scrolling and the fade-ins settle.
  await page.waitForTimeout(300);
}

async function check(page, ctx, where) {
  for (const [kind, detail] of await page.evaluate(inspect, { desktop: ctx.desktop }))
    report(kind, detail, where);
}

/** Reports `kind` unless `target` is on screen and on top once any scrolling has finished. */
async function expectOnTop(page, target, kind, where) {
  let why = "";
  for (let i = 0; i < 8; i++) {
    why = typeof target === "string" ? await page.evaluate(onTop, target) : await target.evaluate(onTop);
    if (!why) return;
    await page.waitForTimeout(250);
  }
  report(kind, why, where);
}

async function tapAt(page, ctx, x, y) {
  if (ctx.mobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

/**
 * Waits until `sel` shows (or reaches `state`), then two frames for scrolling to settle; false on
 * time-out. Generous, because on a busy machine the worker and the canvas can take seconds.
 */
async function shows(page, sel, state = "visible", ms = 8000) {
  const ok = await page
    .locator(sel)
    .first()
    .waitFor({ state, timeout: ms })
    .then(
      () => true,
      () => false,
    );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return ok;
}

/** A screenshot once the entry panel has finished fading in. */
async function snap(page, path) {
  await page.waitForTimeout(300);
  await page.screenshot({ path });
}

async function pressEsc(page, sel, where) {
  await page.keyboard.press("Escape");
  if (!(await shows(page, sel, "hidden", 4000))) report("Esc does not close", sel, where);
}

/** A point on a word inside the text, by view. */
async function textPoint(page, view) {
  const sel = {
    layers: "#wall .layer.newest .layer-text",
    tele: "#wall .tele",
  }[view];
  return page
    .locator(sel)
    .first()
    .evaluate((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const box = document.getElementById("wall-box").getBoundingClientRect();
      const bar = document.getElementById("sentence").getBoundingClientRect();
      // On a phone the numbers stick to the top of the screen.
      const stats =
        window.innerWidth < 1024 ? document.getElementById("stats").getBoundingClientRect().bottom : 0;
      const top = Math.max(bar.bottom, stats, 0) + 6;
      const bottom = Math.min(box.bottom, window.innerHeight - (window.innerWidth < 1024 ? 100 : 0)) - 20;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement?.closest("button, a, .layer-head")) continue;
        const text = n.data;
        for (let i = 0; i < text.length; i++) {
          if (!/[\p{L}]/u.test(text[i])) continue;
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + 1);
          const b = r.getBoundingClientRect();
          // Below the sticky bars and above the bottom of the box and the screen.
          if (b.top > top && b.bottom < bottom) {
            return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
          }
        }
      }
      return null;
    });
}

async function wordStep(page, ctx, where, shot) {
  // A word of the sentence.
  const word = page.locator("#sentence button[data-i]").first();
  await word.click();
  if (!(await shows(page, "#dock"))) report("no entry", "sentence word", where);
  else {
    await check(page, ctx, `${where} +entry`);
    await expectOnTop(page, word, "clicked word covered", `${where} sentence`);
    if (shot) await snap(page, `${shot}-word.png`);
    await pressEsc(page, "#dock", `${where} sentence`);
    if (!(await word.evaluate((el) => el === document.activeElement)))
      report("focus not returned", "sentence word", where);
  }
}

async function textStep(page, ctx, where, shot) {
  if (ctx.view === "tele") {
    const tw = page.locator("#wall .tw").first();
    if ((await tw.count()) === 0) return;
    const before = await page.locator("#s-count").getAttribute("data-total");
    const path = await tw.getAttribute("data-p");
    await tw.click();
    await page.waitForFunction((p) => document.querySelector(`#wall .fold[data-p="${p}"]`), path, {
      timeout: 10_000,
    });
    if (ctx.desktop && !(await shows(page, "#dock"))) report("no entry", "opened word", where);
    await check(page, ctx, `${where} +open`);
    if (shot) await snap(page, `${shot}-wall.png`);
    // Focus moves once the new text is laid out, a frame after it is in.
    const focused = await page
      .waitForFunction(() => document.activeElement?.classList.contains("fold"), null, { timeout: 3000 })
      .then(
        () => true,
        () => false,
      );
    if (!focused) report("focus lost", "after opening a word", where);
    await page.locator(`#wall .fold[data-p="${path}"]`).click();
    await page.waitForFunction((p) => document.querySelector(`#wall .tw[data-p="${p}"]`), path, {
      timeout: 10_000,
    });
    const back = await page
      .waitForFunction((b) => document.getElementById("s-count")?.dataset.total === b, before, {
        timeout: 8000,
      })
      .then(
        () => true,
        () => false,
      );
    if (!back) report("fold back changes the count", "", where);
    if (await page.locator("#dock").isVisible()) await pressEsc(page, "#dock", `${where} tele`);
    return;
  }
  // As a reader would: the text in view first (on a phone the page scrolls around it).
  if (ctx.mobile)
    await page.evaluate(() => document.getElementById("wall-box").scrollIntoView({ block: "start" }));
  const at = await textPoint(page, ctx.view);
  if (!at) {
    report("no word to click", "in the text", where);
    return;
  }
  await tapAt(page, ctx, at.x, at.y);
  if (!(await shows(page, "#dock"))) {
    report("no entry", "word in the text", where);
    return;
  }
  await check(page, ctx, `${where} +entry`);
  await expectOnTop(
    page,
    "word",
    ctx.desktop ? "clicked word covered" : "tapped word hidden by the sheet",
    where,
  );
  if (shot) await snap(page, `${shot}-wall.png`);
  if (ctx.mobile) {
    // Back closes the sheet and stays on the page.
    const url = page.url();
    await page.goBack();
    await page.waitForTimeout(300);
    if (await page.locator("#dock").isVisible()) report("back does not close", "#dock", where);
    if (page.url() !== url) report("back leaves the page", page.url(), where);
  } else {
    await pressEsc(page, "#dock", `${where} text`);
  }
}

async function hopStep(page, ctx, where) {
  const hop = page.locator("#cycles .hop").first();
  if ((await hop.count()) === 0) return;
  await hop.scrollIntoViewIfNeeded();
  await hop.click();
  if (!(await shows(page, "#dock"))) return report("no entry", "loop hop", where);
  await check(page, ctx, `${where} +hop`);
  await expectOnTop(page, hop, "clicked word covered", `${where} hop`);
  if (ctx.desktop) await expectOnTop(page, "#more", "depth button out of reach", `${where} hop`);
  await pressEsc(page, "#dock", `${where} hop`);
  // A loop's own image opens where the page's image does, and closing it gives the button its focus back.
  const make = page.locator("#cycles .loop-image").first();
  if ((await make.count()) === 0) return report("no image button", "#cycles .loop-image", where);
  await make.scrollIntoViewIfNeeded();
  await make.click();
  const sel = ctx.desktop ? "#dock" : "#sheet";
  if (!(await shows(page, sel))) return report("no loop image", sel, where);
  if (ctx.desktop && !(await page.locator("#dock-img").isVisible()))
    report("no loop image", "#dock-img", where);
  await check(page, ctx, `${where} +loop image`);
  await pressEsc(page, sel, `${where} loop image`);
  if (!(await make.evaluate((el) => el === document.activeElement)))
    report("focus not returned", "#cycles .loop-image", where);
}

async function depthStep(page, ctx, where, depth) {
  const more = page.locator("#more");
  await more.scrollIntoViewIfNeeded();
  await expectOnTop(page, "#more", "depth button out of reach", where);
  if (depth >= 6) return;
  await more.click();
  await waitResult(page, depth + 1);
  await check(page, ctx, `${where} +more`);
  if (ctx.view === "layers")
    await expectOnTop(page, "#wall .layer.newest .layer-head", "new layer not in view", where);
  await page.locator("#less").click();
  await waitResult(page, depth);
}

/** The other display and back: same sentence, same depth, and the page does not move. */
async function switchStep(page, ctx, where) {
  const other = ctx.view === "tele" ? "layers" : "tele";
  for (const [to, back] of [
    [other, false],
    [ctx.view, true],
  ]) {
    const b = page.locator(`#view-switch button[data-view="${to}"]`);
    // A click scrolls the button into view first; the page must not move after that.
    await b.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => ({
      y: window.scrollY,
      max: document.documentElement.scrollHeight - window.innerHeight,
      depth: document.getElementById("s-depth")?.textContent,
      q: document.getElementById("q")?.value,
      bar: document.getElementById("view-switch")?.getBoundingClientRect().top,
      box: document.getElementById("wall-box")?.getBoundingClientRect().top,
    }));
    await expectOnTop(page, `#view-switch button[data-view="${to}"]`, "display switch out of reach", where);
    // Pressed with the mouse where it is, as a reader would: locator.click() first scrolls a
    // stuck button to where it would sit unstuck, which moves the rail on its own.
    const r = await b.boundingBox();
    if (!r) return report("switch not shown", to, where);
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await page.waitForFunction(
      (v) =>
        document.getElementById("wall-box")?.dataset.view === v &&
        document.querySelector(v === "tele" ? "#wall .tele" : "#wall .layers"),
      to,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({
      y: window.scrollY,
      max: document.documentElement.scrollHeight - window.innerHeight,
      depth: document.getElementById("s-depth")?.textContent,
      q: document.getElementById("q")?.value,
      bar: document.getElementById("view-switch")?.getBoundingClientRect().top,
      box: document.getElementById("wall-box")?.getBoundingClientRect().top,
      url: location.search,
    }));
    const tag = `${where} ${back ? "back to" : "to"} ${to}`;
    if ((await b.getAttribute("aria-pressed")) !== "true") report("switch not pressed", to, tag);
    if (after.q !== before.q) report("switch changes the sentence", `${before.q} → ${after.q}`, tag);
    // Layers start at 1, so a telescopic depth of 0 becomes 1; otherwise the depth stays.
    if (after.depth !== before.depth && !(before.depth === "0" && after.depth === "1"))
      report("switch changes the depth", `${before.depth} → ${after.depth}`, tag);
    const wantQuery = to === "tele" ? "" : `?view=${to}`;
    if (after.url !== wantQuery) report("switch not in the address", `${after.url} for ${to}`, tag);
    // The text box stays where it was on screen, unless the page ran out of room to keep it there.
    const clamped = after.y <= 0 || after.y >= after.max - 1;
    if (!clamped && Math.abs((after.box ?? 0) - (before.box ?? 0)) > 2)
      report("page jumps on switch", `box at ${before.box} → ${after.box}`, tag);
    if (Math.abs((after.bar ?? 0) - (before.bar ?? 0)) > 2 && Math.abs(after.y - before.y) <= 2)
      report("switch moves", `${before.bar} → ${after.bar}`, tag);
    await check(page, ctx, tag);
  }
}

async function shareStep(page, ctx, where, shot) {
  for (const id of ["copy-link", "copy-text"]) {
    const b = page.locator(`#${id}`);
    await b.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.getElementById("toast")?.classList.remove("show"));
    await b.click();
    await shows(page, "#toast.show");
    await check(page, ctx, `${where} +${id}`);
    const toast = await page.locator("#toast").textContent();
    // A text too long for the clipboard is not a failure: the toast says so and offers the file.
    const tooLong = /剪贴板装不下|more than a clipboard/.test(toast ?? "");
    if (!toast || (!tooLong && /没复制成功|didn't copy|Couldn't|failed/i.test(toast)))
      report("copy failed", `${id}: ${toast}`, where);
    if (id === "copy-text") {
      if (tooLong) await expectOnTop(page, "#toast .toast-action", "toast offer out of reach", where);
      if (shot) await snap(page, `${shot}-copy.png`);
    }
  }
  // The whole text as a file.
  const dl = page.waitForEvent("download", { timeout: 60_000 });
  await page.locator("#download-text").click();
  const file = await dl.then(
    (d) => d,
    () => null,
  );
  if (!file) report("no download", "#download-text", where);
  else if (!/^(套娃词典-.+-第\d+层|unabridged-.+-layer-\d+)\.txt$/.test(file.suggestedFilename()))
    report("odd file name", file.suggestedFilename(), where);
  await check(page, ctx, `${where} +download`);
  await page.locator("#make-image").click();
  const sel = ctx.desktop ? "#dock" : "#sheet";
  if (!(await shows(page, sel))) return report("no share image", sel, where);
  if (ctx.desktop && !(await page.locator("#dock-img").isVisible()))
    report("no share image", "#dock-img", where);
  await check(page, ctx, `${where} +image`);
  await pressEsc(page, sel, `${where} image`);
}

const FOCUS_KINDS = [
  ".lang-switch",
  "#q",
  "#go",
  ".chip",
  "#less",
  "#more",
  "#view-switch button",
  "#sentence button[data-i]",
  "#wall .layer-toggle",
  "#wall .tw",
  "#wall .fold",
  "#cycles .hop",
  "#cycles .loop-image",
  "#copy-link",
  "#copy-text",
  "#download-text",
  "#make-image",
  ".footer a",
];

async function focusStep(page, where) {
  await page.keyboard.press("Tab");
  for (const sel of FOCUS_KINDS) {
    const all = page.locator(sel);
    const n = await all.count();
    if (n === 0) continue;
    for (const el of n > 1 ? [all.first(), all.last()] : [all.first()]) {
      if (!(await el.isVisible())) continue;
      await el.focus();
      const f = await page.evaluate(focusState);
      if (!f.ok) report("focus not visible", `${sel}: ${f.why}`, where);
      const why = await el.evaluate(onTop);
      if (why) report("focused control hidden", `${sel}: ${why}`, where);
    }
  }
  await page.evaluate(() => document.activeElement?.blur());
}

async function languageStep(page, ctx, where) {
  await page.locator(".lang-switch").click();
  await page.waitForLoadState("domcontentloaded");
  const kept = ctx.view === "tele" ? !page.url().includes("view=") : page.url().includes(`?view=${ctx.view}`);
  if (!kept) report("view lost on language switch", page.url(), where);
  await page.goBack();
}

async function exampleStep(page, ctx, where) {
  const chip = page.locator(".chip").last();
  await chip.scrollIntoViewIfNeeded();
  await chip.click();
  await waitResult(page, 1);
  await check(page, ctx, `${where} +example`);
}

async function runCase(browser, c) {
  const { view, w, h, scheme, lang } = c;
  const L = LANGS[lang];
  const mobile = w < 500;
  const desktop = w >= 1024;
  const ctx = { view, mobile, desktop };
  const name = `${w}x${h}-${scheme}-${lang}-${view}`;
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: scheme,
    locale: L.locale,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") report("console error", m.text().slice(0, 160), name);
  });
  page.on("pageerror", (e) => report("page error", String(e).slice(0, 160), name));
  const url = (d) => `${BASE}${L.path}${query(view)}#q=${encodeURIComponent(L.q)}&d=${d}`;
  try {
    // The first screen, before any result.
    await page.goto(`${BASE}${L.path}${query(view)}`);
    await page.locator("#go:not([disabled])").waitFor({ timeout: 30_000 });
    await check(page, ctx, `${name} first screen`);

    for (const d of DEPTHS) {
      const where = `${name} d${d}`;
      await page.goto(url(d));
      await waitResult(page, d);
      await check(page, ctx, where);
      const shot = SHOTS && d === 3 && (scheme === "light" || SHOT_DARK.has(w)) ? `${SHOTS}/${name}` : "";
      // Dark only changes colours: its layout and focus rings are checked at every depth, but
      // the clicks that light already made are repeated only where a screenshot is wanted.
      const light = scheme === "light";
      for (const [step, fn] of [
        ["word", () => (light || shot) && wordStep(page, ctx, where, shot)],
        ["text", () => (light || shot) && textStep(page, ctx, where, shot)],
        ["hop", () => light && hopStep(page, ctx, where)],
        ["depth", () => light && depthStep(page, ctx, where, d)],
        ["switch", () => light && switchStep(page, ctx, where)],
        ["share", () => (light || shot) && shareStep(page, ctx, where, shot)],
        ["focus", () => focusStep(page, where)],
      ]) {
        try {
          await fn();
        } catch (e) {
          report(
            "step failed",
            `${step}: ${String(e.message ?? e)
              .split("\n")[0]
              .slice(0, 140)}`,
            where,
          );
          await page.keyboard.press("Escape").catch(() => {});
        }
      }
    }
    if (scheme === "dark") return;
    await exampleStep(page, ctx, `${name} example`).catch((e) =>
      report("step failed", `example: ${String(e.message).split("\n")[0]}`, name),
    );
    await languageStep(page, ctx, name).catch((e) =>
      report("step failed", `language: ${String(e.message).split("\n")[0]}`, name),
    );
  } catch (e) {
    report(
      "case failed",
      String(e.message ?? e)
        .split("\n")[0]
        .slice(0, 160),
      name,
    );
  } finally {
    await context.close();
  }
}

/** The language hint on the Chinese page, for a browser that is not set to Chinese. */
async function runHint(browser, w, h, scheme) {
  const mobile = w < 500;
  const where = `${w}x${h}-${scheme}-hint`;
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: scheme,
    locale: "en-US",
  });
  const page = await context.newPage();
  try {
    await page.goto(BASE);
    const hint = page.locator("#lang-hint");
    if (!(await hint.isVisible())) report("hint missing", "", where);
    await check(page, { desktop: w >= 1024 }, where);
    await page.locator("#lang-hint-close").click();
    if (await hint.isVisible()) report("hint does not close", "", where);
    await page.reload();
    if (await hint.isVisible()) report("hint comes back", "", where);
  } catch (e) {
    report("case failed", String(e.message).split("\n")[0], where);
  } finally {
    await context.close();
  }
}

const cases = [];
for (const [w, h] of VIEWPORTS)
  for (const scheme of SCHEMES)
    for (const lang of Object.keys(LANGS))
      for (const view of VIEWS) {
        const c = { view, w, h, scheme, lang };
        if (!ONLY || `${w}x${h}-${scheme}-${lang}-${view}`.includes(ONLY)) cases.push(c);
      }

if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const started = Date.now();
const browser = await chromium.launch();
let done = 0;
const queue = [...cases];
await Promise.all(
  Array.from({ length: JOBS }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      await runCase(browser, c);
      done++;
      // Partial results survive if the run is stopped.
      if (REPORT) writeFileSync(REPORT, JSON.stringify([...problems.values()], null, 2));
      if (done % 8 === 0) console.error(`${done}/${cases.length} cases, ${problems.size} kinds of problem`);
    }
  }),
);
if (!ONLY) for (const [w, h] of VIEWPORTS) for (const scheme of SCHEMES) await runHint(browser, w, h, scheme);
await browser.close();

const list = [...problems.values()].sort((a, b) => b.where.length - a.where.length);
console.log(
  `${cases.length} cases (${VIEWS.length} views × ${VIEWPORTS.length} sizes × ${SCHEMES.length} schemes × ${
    Object.keys(LANGS).length
  } languages, depths ${DEPTHS.join("/")}) in ${Math.round((Date.now() - started) / 1000)} s`,
);
if (list.length === 0) console.log("no problems found");
for (const p of list) {
  console.log(`\n${p.kind}: ${p.detail}  (${p.where.length}×)`);
  for (const w of p.where.slice(0, 4)) console.log(`    ${w}`);
}
if (REPORT) writeFileSync(REPORT, JSON.stringify(list, null, 2));
process.exitCode = list.length ? 1 : 0;
