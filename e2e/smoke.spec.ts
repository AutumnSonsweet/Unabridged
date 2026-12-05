import { expect, type Page, test } from "@playwright/test";

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** Waits until a result for `depth` is on screen, not just the placeholder of a shared link. */
async function settled(page: Page, depth: number): Promise<void> {
  await expect(page.locator("#s-depth")).toHaveText(String(depth), { timeout: 30_000 });
  await expect(page.locator("body")).not.toHaveClass(/arriving/, { timeout: 30_000 });
  await expect(page.locator("#s-count")).toHaveAttribute("data-total", /^\d+$/);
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

/** Characters counted the way the app counts them: code points, no whitespace. */
async function count(page: Page): Promise<bigint> {
  return BigInt((await page.locator("#s-count").getAttribute("data-total")) ?? "0");
}

test("expands an example, one layer at a time", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("套娃词典");
  await expect(page.locator("#go")).toHaveText("展开", { timeout: 30_000 });

  await page.getByRole("button", { name: "我错了", exact: true }).click();
  await expect(page.locator("#result")).toBeVisible();
  // The default display: every word of the sentence gave way to its definition, each one tappable.
  await expect(page.locator("#wall .tele")).toBeVisible();
  await expect(page.locator('#view-switch button[data-view="tele"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#wall .tw").first()).toBeVisible();
  await expect(page.locator("#wall")).not.toContainText("错（");
  await expect(page.locator("#s-depth")).toHaveText("1");
  const first = await count(page);
  expect(first).toBeGreaterThan(3n);
  await expect(page).toHaveURL(/\/Unabridged\/#q=.*&d=1$/);

  await page.locator("#more").click();
  await expect(page.locator("#s-depth")).toHaveText("2");
  await expect.poll(() => count(page)).toBeGreaterThan(first);
  await expect(page).toHaveURL(/\/Unabridged\/#q=.*&d=2$/);
  await expect(page.locator("#cycles li").first()).toBeAttached();

  const body = (await page.locator("body").textContent()) ?? "";
  expect(body).not.toMatch(/undefined|NaN/);
  expect(errors).toEqual([]);
});

test("rapid clicks land on the right depth", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`./#q=${encodeURIComponent("收到")}&d=1`);
  await settled(page, 1);
  const more = page.locator("#more");
  for (let i = 0; i < 10; i++) await more.click({ delay: 0 });
  await expect(page.locator("#s-depth")).toHaveText("11");
  await expect(page).toHaveURL(/&d=11$/);
  await expect.poll(() => count(page)).toBeGreaterThan(10_000n);
  for (let i = 0; i < 4; i++) await page.locator("#less").click({ delay: 0 });
  await expect(page).toHaveURL(/&d=7$/);
  await expect(page.locator("#s-depth")).toHaveText("7");
  expect(errors).toEqual([]);
});

test("clicks while a shared link is still loading are not lost", async ({ page }) => {
  // Hold the dictionary back so the clicks land on the placeholder.
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/dict-.*\.tsv/, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(`./#q=${encodeURIComponent("收到")}&d=2`);
  await expect(page.locator("body")).toHaveClass(/arriving/);
  await page.locator("#more").click();
  await page.locator("#more").click();
  await expect(page.locator("#s-depth")).toHaveText("4");
  release();
  await settled(page, 4);
  await expect(page).toHaveURL(/&d=4$/);
});

test("a shared link opens the same wall, even a deep one", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`./#q=${encodeURIComponent("在吗")}&d=12`);
  await settled(page, 12);
  await expect(page.locator("#q")).toHaveValue("在吗");
  await expect(page.locator("#tail")).toBeVisible();
  await expect(page.locator("#tail")).toContainText("后面还有");

  // The wall stays within the DOM budget however deep it goes.
  const nodes = await page.locator("#wall").evaluate((el) => {
    let n = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ALL);
    while (walker.nextNode()) n++;
    return n;
  });
  expect(nodes).toBeLessThanOrEqual(20_000);
  expect(errors).toEqual([]);
});

test("says so when nothing is in the dictionary or the input is too long", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#go")).toHaveText("展开", { timeout: 30_000 });

  await page.locator("#q").fill("？！");
  await page.locator("#go").click();
  await expect(page.locator("#hint")).toHaveText("这句话太朴素了，词典里一个词都没查到。");
  await expect(page.locator("#result")).toBeHidden();

  await page.locator("#q").fill("我".repeat(31));
  await expect(page.locator("#hint")).toContainText("再长宇宙就不够用了");
  await page.locator("#go").click();
  await expect(page.locator("#result")).toBeHidden();
});

test("clicking a word shows its entry, and Esc puts it away", async ({ page }) => {
  await page.goto(`./?view=layers#q=${encodeURIComponent("收到")}&d=1`);
  await settled(page, 1);
  await page.locator("#sentence button").first().click();
  const dock = page.locator("#dock");
  await expect(dock).toBeVisible();
  await expect(page.locator("#entry-word")).toHaveText("收到");
  await expect(dock.getByRole("link")).toHaveAttribute("href", /zh\.wiktionary\.org\/wiki\//);
  await page.keyboard.press("Escape");
  await expect(dock).toBeHidden();

  // Inside the text: the first character of layer 1, 得 of 得到.
  const at = await charPoint(page, "#layer-1 .layer-text", 0);
  await page.mouse.click(at.x, at.y);
  await expect(dock).toBeVisible();
  await expect(page.locator("#entry-word")).toHaveText("得到");
});

test("a loop becomes an image of its own, named after its word", async ({ page, isMobile }) => {
  const errors = watchConsole(page);
  await page.goto(`./#q=${encodeURIComponent("甜")}&d=1`);
  await settled(page, 1);
  await expect(page.locator("#s-stack")).toHaveText("按每页 1000 字打印，一共 1 页。");
  const make = page.getByRole("button", { name: "生成“甜”这一圈的图片" });
  await make.click();
  // A phone shows it in the sheet, a desktop in the dock beside the text.
  const img = page.locator(isMobile ? "#sheet-img" : "#dock-img");
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute("src", /^data:image\/png;base64,/);
  await expect(img).toHaveAttribute("alt", "“甜”查了 2 次又查回自己的分享图");
  // A touch screen saves by long press; elsewhere the button downloads it.
  if (!isMobile) {
    const pending = page.waitForEvent("download");
    await page.locator("#dock-download").click();
    expect((await pending).suggestedFilename()).toBe("套娃词典-甜-绕圈.png");
  }
  // Closing it puts focus back on the button that made it.
  await page.locator(isMobile ? "#sheet-close" : "#dock-image-close").click();
  await expect(make).toBeFocused();
  expect(errors).toEqual([]);
});
