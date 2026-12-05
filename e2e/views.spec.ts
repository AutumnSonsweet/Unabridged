// The two ways of showing a result, the switch between them, and the rule that
// a word's entry never covers the text being read.

import { expect, type Page, test } from "@playwright/test";

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function settled(page: Page, depth: number): Promise<void> {
  await expect(page.locator("#s-depth")).toHaveText(String(depth), { timeout: 30_000 });
  await expect(page.locator("body")).not.toHaveClass(/arriving/, { timeout: 30_000 });
  await expect(page.locator("#wall")).not.toBeEmpty();
}

/** The exact count behind the stats line. */
async function count(page: Page): Promise<bigint> {
  return BigInt((await page.locator("#s-count").getAttribute("data-total")) ?? "0");
}

/** Centre of the n-th character of the first text under `selector`. */
async function charPoint(page: Page, selector: string, n: number): Promise<{ x: number; y: number }> {
  return page
    .locator(selector)
    .first()
    .evaluate((el, n) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode() as Text | null;
      if (!node) throw new Error("no text");
      const r = document.createRange();
      r.setStart(node, n);
      r.setEnd(node, n + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }, n);
}

/** Where the highlighted word is on screen. */
async function wordRect(page: Page): Promise<{ top: number; bottom: number } | null> {
  return page.evaluate(() => {
    const hl = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get("word");
    const range = hl ? [...hl][0] : undefined;
    if (!range) return null;
    const b = range.getBoundingClientRect();
    return { top: b.top, bottom: b.bottom };
  });
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("layers: each step adds a layer below, in view", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`./?view=layers#q=${encodeURIComponent("收到")}&d=1`);
  await settled(page, 1);
  await expect(page.locator("#layer-1")).toContainText("得到；获得");
  await expect(page.locator("#s-exact")).toContainText("第 1 层一共 5 字");
  await expect(page.locator("#sentence .share-n")).toHaveCount(1);

  await page.locator("#more").click();
  await settled(page, 2);
  await expect(page.locator("#wall .layer")).toHaveCount(3);
  await expect(page.locator("#layer-2")).toHaveClass(/newest/);
  await expect(page.locator("#layer-1")).toHaveClass(/old/);
  await expect(page.locator("#layer-2")).toBeInViewport();
  expect(errors).toEqual([]);
});

test("telescopic: a click opens a word where it stands, and folds it back", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`./#q=${encodeURIComponent("收到")}&d=1`);
  await settled(page, 1);
  await expect(page.locator("#wall .tele")).toBeVisible();
  await expect(page.locator("#wall")).toContainText("得到；获得");
  const before = await count(page);
  expect(before).toBe(5n);

  await page.locator("#wall .tw", { hasText: "得到" }).click();
  await expect(page.locator('#wall .fold[data-p="0.0"]')).toBeVisible();
  await expect.poll(() => count(page)).toBeGreaterThan(before);
  await expect(page).toHaveURL(/\/Unabridged\/#q=[^&]+&d=1&open=/);
  await expect(page.locator("#s-depth")).toHaveText("2");

  await page.locator('#wall .fold[data-p="0.0"]').click();
  await expect.poll(() => count(page)).toBe(before);
  await expect(page).toHaveURL(/\/Unabridged\/#q=[^&]+&d=1$/);

  // The big button opens every word on screen one more level.
  await page.locator("#more").click();
  await settled(page, 2);
  await expect(page.locator("#wall .fold")).not.toHaveCount(1);
  expect(errors).toEqual([]);
});

test("the display switch keeps the sentence, the depth and the place on the page", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`./#q=${encodeURIComponent("收到")}&d=1`);
  await settled(page, 1);
  // A word opened by hand: two deep.
  await page.locator("#wall .tw", { hasText: "得到" }).click();
  await expect(page.locator("#s-depth")).toHaveText("2");
  await expect(page).toHaveURL(/&d=1&open=[^&]+$/);
  const opened = new URL(page.url()).hash;
  const tele = page.locator('#view-switch button[data-view="tele"]');
  const layers = page.locator('#view-switch button[data-view="layers"]');
  await expect(tele).toHaveAttribute("aria-pressed", "true");
  await expect(layers).toBeInViewport();

  await page.evaluate(() => window.scrollTo(0, 120));
  // Where the click will be made: Playwright scrolls the button into view first.
  await layers.scrollIntoViewIfNeeded();
  const box = ((await page.locator("#wall-box").boundingBox()) as Box).y;
  const at = (await layers.boundingBox()) as Box;
  await layers.click();
  await expect(page.locator("#wall .layers")).toBeVisible();
  await expect(layers).toHaveAttribute("aria-pressed", "true");
  await expect(tele).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#s-depth")).toHaveText("2");
  await expect(page.locator("#q")).toHaveValue("收到");
  await expect(page.locator("#wall .layer")).toHaveCount(3);
  await expect(page).toHaveURL(/\/Unabridged\/\?view=layers#q=[^&]+&d=2$/);
  // Nothing moved: not the text box, not the switch.
  await page.waitForTimeout(300);
  expect(Math.abs(((await page.locator("#wall-box").boundingBox()) as Box).y - box)).toBeLessThanOrEqual(2);
  expect(Math.abs(((await layers.boundingBox()) as Box).y - at.y)).toBeLessThanOrEqual(2);

  // And back: the word opened by hand is open again.
  await tele.click();
  await expect(page.locator("#wall .tele")).toBeVisible();
  await expect(page.locator('#wall .fold[data-p="0.0"]')).toBeVisible();
  await expect(page.locator("#s-depth")).toHaveText("2");
  expect(new URL(page.url()).hash).toBe(opened);
  expect(new URL(page.url()).search).toBe("");

  // The other page keeps the display.
  await layers.click();
  await expect(page).toHaveURL(/\?view=layers#/);
  await page.locator(".lang-switch").click();
  await expect(page).toHaveURL(/\/en\/\?view=layers$/);
  await page.goBack();
  await settled(page, 2);
  await expect(page.locator("#wall .layers")).toBeVisible();

  expect(errors).toEqual([]);
});

test("links to the displays that were retired open the telescopic one", async ({ page }) => {
  const errors = watchConsole(page);
  for (const link of [
    `./?view=notes#q=${encodeURIComponent("收到")}&d=2`,
    `./?view=brackets#q=${encodeURIComponent("收到")}&d=2`,
    `./#q=${encodeURIComponent("收到")}&d=2&view=notes`,
  ]) {
    await page.goto(link);
    await settled(page, 2);
    await expect(page.locator("#wall .tele")).toBeVisible();
    await expect(page.locator('#view-switch button[data-view="tele"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page).toHaveURL(/\/Unabridged\/#q=[^&]+&d=2$/);
  }
  // An old link to the layers, with the view in the hash, still opens them.
  await page.goto(`./#q=${encodeURIComponent("收到")}&d=2&view=layers`);
  await settled(page, 2);
  await expect(page.locator("#wall .layers")).toBeVisible();
  await expect(page).toHaveURL(/\?view=layers#q=[^&]+&d=2$/);
  expect(errors).toEqual([]);
});

test("a word's entry never covers the text", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop layout");
  const errors = watchConsole(page);
  await page.goto(`./?view=layers#q=${encodeURIComponent("我错了")}&d=3`);
  await settled(page, 3);
  const wall = (await page.locator("#wall-box").boundingBox()) as Box;

  // Nothing hidden is in the way of a click: the middle of the text is the text.
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest("#wall-box") !== null,
    { x: wall.x + wall.width / 2, y: wall.y + wall.height / 2 },
  );
  expect(hit).toBe(true);

  const at = await charPoint(page, "#wall .layer.newest .layer-text", 0);
  await page.mouse.click(at.x, at.y);
  const dock = page.locator("#dock");
  await expect(dock).toBeVisible();
  expect(overlaps((await dock.boundingBox()) as Box, wall)).toBe(false);
  // The word clicked is still there to read, and the page did not move.
  const word = await wordRect(page);
  expect(word).not.toBeNull();
  expect(
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("#wall") !== null, at),
  ).toBe(true);

  // A loop hop in the rail: the entry is in the rail too, still off the text.
  await page.locator("#cycles .hop").first().click();
  await expect(dock).toBeVisible();
  expect(overlaps((await dock.boundingBox()) as Box, wall)).toBe(false);
  await expect(page.locator("#cycles .hop").first()).toBeInViewport();

  await page.keyboard.press("Escape");
  await expect(dock).toBeHidden();
  await expect(page.locator("#cycles .hop").first()).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("on a phone the entry is a sheet that keeps the word in view", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "phone layout");
  const errors = watchConsole(page);
  await page.goto(`./?view=layers#q=${encodeURIComponent("我错了")}&d=3`);
  await settled(page, 3);
  const before = page.url();

  // A word low in the visible text, where a sheet would land on it.
  const box = (await page.locator("#wall-box").boundingBox()) as Box;
  const low = Math.min(box.y + box.height, (page.viewportSize()?.height ?? 800) - 110) - 30;
  await page.mouse.click(box.x + box.width / 2, low);
  const dock = page.locator("#dock");
  await expect(dock).toBeVisible();
  const sheet = (await dock.boundingBox()) as Box;
  const word = await wordRect(page);
  expect(word).not.toBeNull();
  expect(word?.bottom ?? Infinity).toBeLessThanOrEqual(sheet.y);
  expect(word?.top ?? -1).toBeGreaterThanOrEqual(0);

  // The page still scrolls while it is open.
  const y0 = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => window.scrollBy(0, 150));
  expect(await page.evaluate(() => window.scrollY)).not.toBe(y0);

  // Back closes it without leaving the page.
  await page.goBack();
  await expect(dock).toBeHidden();
  expect(page.url()).toBe(before);

  // So does a tap outside it.
  await page.locator("#sentence button").first().click();
  await expect(dock).toBeVisible();
  await page.locator("#stats").click();
  await expect(dock).toBeHidden();
  expect(errors).toEqual([]);
});

for (const view of ["layers", "tele"]) {
  test(`on a phone a tapped word stays put after a long result arrives below the fold (${view})`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "mobile", "phone layout");
    await phoneLongResult(page, view);
  });
}

async function phoneLongResult(page: Page, view: string): Promise<void> {
  const errors = watchConsole(page);
  const query = view === "tele" ? "" : `?view=${view}`;
  await page.goto(`./${query}#q=${encodeURIComponent("我错了")}&d=3`);
  await settled(page, 3);
  // Read to the bottom of the page, then go six deep from there.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.goto(`./${query}#q=${encodeURIComponent("我错了")}&d=6`);
  await settled(page, 6);

  const word = page.locator("#sentence button[data-i]").first();
  await word.click();
  const dock = page.locator("#dock");
  await expect(dock).toBeVisible();
  await page.waitForTimeout(600);
  const sheet = (await dock.boundingBox()) as Box;
  const r = (await word.boundingBox()) as Box;
  expect(r.y).toBeGreaterThanOrEqual(0);
  expect(r.y + r.height).toBeLessThanOrEqual(sheet.y);

  // A toast that was already up moves above the sheet rather than sitting on it.
  await page.locator("#dock-close").click();
  await page.locator("#copy-link").click();
  await expect(page.locator("#toast")).toHaveClass(/show/);
  await word.click();
  await expect(dock).toBeVisible();
  const t = (await page.locator("#toast").boundingBox()) as Box;
  expect(overlaps(t, (await dock.boundingBox()) as Box)).toBe(false);
  expect(errors).toEqual([]);
}
