import { expect, type Page, test } from "@playwright/test";

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** Dictionary files the page asked for. */
function watchDictionaries(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (/\.tsv(\.gz)?$/.test(r.url())) urls.push(new URL(r.url()).pathname);
  });
  return urls;
}

async function words(page: Page): Promise<bigint> {
  return BigInt((await page.locator("#s-count").getAttribute("data-total")) ?? "0");
}

test("the English page expands an example, one layer at a time", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto("./en/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Unabridged");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#go")).toHaveText("Expand", { timeout: 30_000 });

  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(page.locator("#wall .tele")).toBeVisible();
  await expect(page.locator('#view-switch button[data-view="tele"]')).toHaveText("Word by word");
  await expect(page.locator('#view-switch button[data-view="layers"]')).toHaveText("Layer by layer");
  await expect(page.locator("#wall")).not.toContainText("Got (");
  await expect(page.locator("#s-depth")).toHaveText("1");
  await expect(page.locator("#s-count")).toContainText("words");
  const first = await words(page);
  expect(first).toBeGreaterThan(2n);
  await expect(page).toHaveURL(/en\/#q=Got%20it&d=1$/);

  await page.locator("#more").click();
  await expect(page.locator("#s-depth")).toHaveText("2");
  await expect.poll(() => words(page)).toBeGreaterThan(first);
  await expect(page.locator("#s-time")).toContainText(/second|minute/);
  await expect(page.locator("#s-book")).toContainText("%");
  await expect(page.locator("#cycles")).toContainText("get");

  const body = (await page.locator("body").textContent()) ?? "";
  expect(body).not.toMatch(/undefined|NaN|字/);
  expect(errors).toEqual([]);
});

test("each page loads only its own dictionary", async ({ page }) => {
  const en = watchDictionaries(page);
  await page.goto(`./en/#q=${encodeURIComponent("No worries")}&d=1`);
  await expect(page.locator("#s-depth")).toHaveText("1", { timeout: 30_000 });
  await expect(page.locator("#wall .tele")).toBeVisible();
  // The dictionary and its supplement, once each.
  expect(en).toHaveLength(2);
  const plain = (url: string) => url.replace(/\.gz$/, "");
  const enFiles = en.map(plain);

  const zh = watchDictionaries(page);
  await page.goto(`./#q=${encodeURIComponent("收到")}&d=1`);
  await expect(page.locator("#wall .tele")).toBeVisible({ timeout: 30_000 });
  expect(zh.length).toBeGreaterThan(0);
  for (const url of zh) expect(enFiles).not.toContain(plain(url));
});

test("an English shared link opens the same wall, and words open their entry", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`./en/#q=${encodeURIComponent("You up?")}&d=3`);
  await expect(page.locator("#s-depth")).toHaveText("3", { timeout: 30_000 });
  await expect(page.locator("body")).not.toHaveClass(/arriving/, { timeout: 30_000 });
  await expect(page.locator("#q")).toHaveValue("You up?");

  await page.locator("#sentence button", { hasText: "up" }).click();
  await expect(page.locator("#dock")).toBeVisible();
  await expect(page.locator("#entry-word")).toHaveText("up");
  await expect(page.locator("#dock").getByRole("link")).toHaveAttribute(
    "href",
    "https://en.wiktionary.org/wiki/up#English",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("#dock")).toBeHidden();
  expect(errors).toEqual([]);
});

test("the English page counts its limit in words", async ({ page }) => {
  await page.goto("./en/");
  await expect(page.locator("#go")).toHaveText("Expand", { timeout: 30_000 });
  await page.locator("#q").fill("?!");
  await page.locator("#go").click();
  await expect(page.locator("#hint")).toContainText("None of those words");
  await page.locator("#q").fill(Array.from({ length: 16 }, () => "word").join(" "));
  await expect(page.locator("#hint")).toContainText("15 words at most; that's 16.");
});

test("the language switch goes to the other page and back", async ({ page }) => {
  await page.goto("./en/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Unabridged");
  await page.getByRole("link", { name: "中文" }).click();
  await expect(page).toHaveURL(/\/Unabridged\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("套娃词典");
  await page.getByRole("link", { name: "English", exact: true }).click();
  await expect(page).toHaveURL(/\/Unabridged\/en\/$/);
});

test.describe("the hint on the Chinese page", () => {
  test.use({ locale: "en-US" });

  test("shows for an English browser, and stays gone once dismissed", async ({ page }) => {
    await page.goto("./");
    const hint = page.locator("#lang-hint");
    await expect(hint).toBeVisible();
    await expect(hint.getByRole("link")).toHaveAttribute("href", "./en/");
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(hint).toBeHidden();
    await page.reload();
    await expect(page.locator("#go")).toHaveText("展开", { timeout: 30_000 });
    await expect(hint).toBeHidden();
    // never a redirect
    await expect(page).toHaveURL(/\/Unabridged\/$/);
  });
});

test.describe("the hint for a Chinese browser", () => {
  test.use({ locale: "zh-CN" });

  test("does not show", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator("#go")).toHaveText("展开", { timeout: 30_000 });
    await expect(page.locator("#lang-hint")).toBeHidden();
  });
});
