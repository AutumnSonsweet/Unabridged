// Copying and downloading the whole text, in both languages and both displays.

import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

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

/** The text a display shows, without the small words that fold an opened passage back. */
async function onScreen(page: Page): Promise<string> {
  return page.locator("#wall").evaluate((wall) => {
    const newest = wall.querySelector(".layer.newest .layer-text");
    if (newest) return newest.textContent ?? "";
    const copy = wall.cloneNode(true) as HTMLElement;
    for (const fold of copy.querySelectorAll(".fold")) fold.remove();
    return copy.textContent ?? "";
  });
}

async function clipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

async function download(page: Page, click: () => Promise<void>) {
  const pending = page.waitForEvent("download", { timeout: 90_000 });
  await click();
  const file = await pending;
  const path = await file.path();
  return { name: file.suggestedFilename(), text: readFileSync(path, "utf8") };
}

const cases = [
  { lang: "zh", path: "./", q: "收到", copied: "全文复制好了。", copy: "复制全文", save: "下载 TXT" },
  {
    lang: "en",
    path: "./en/",
    q: "I'm sorry",
    copied: "Copied, all of it.",
    copy: "Copy text",
    save: "Download .txt",
  },
] as const;

for (const c of cases) {
  test(`${c.lang}: copies and downloads the telescopic text, words opened by hand included`, async ({
    page,
  }) => {
    const errors = watchConsole(page);
    await page.goto(`${c.path}#q=${encodeURIComponent(c.q)}&d=1`);
    await settled(page, 1);
    await page.locator("#wall .tw").first().click();
    await expect(page.locator("#s-depth")).toHaveText("2");
    const text = await onScreen(page);
    expect(text.length).toBeGreaterThan(5);

    await page.getByRole("button", { name: c.copy, exact: true }).click();
    await expect(page.locator("#toast")).toHaveText(c.copied);
    expect(await clipboard(page)).toBe(text);

    const file = await download(page, () => page.getByRole("button", { name: c.save, exact: true }).click());
    expect(file.name).toBe(c.lang === "zh" ? "套娃词典-收到-第2层.txt" : "unabridged-im-sorry-layer-2.txt");
    expect(file.text).toBe(`${text}\n`);
    expect(errors).toEqual([]);
  });

  test(`${c.lang}: copies and downloads the newest layer`, async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto(`${c.path}?view=layers#q=${encodeURIComponent(c.q)}&d=3`);
    await settled(page, 3);
    await expect(page.locator("#tail")).toBeHidden();
    const text = await onScreen(page);

    await page.getByRole("button", { name: c.copy, exact: true }).click();
    await expect(page.locator("#toast")).toHaveText(c.copied);
    expect(await clipboard(page)).toBe(text);

    const file = await download(page, () => page.getByRole("button", { name: c.save, exact: true }).click());
    expect(file.name).toBe(c.lang === "zh" ? "套娃词典-收到-第3层.txt" : "unabridged-im-sorry-layer-3.txt");
    expect(file.text).toBe(`${text}\n`);
    expect(errors).toEqual([]);
  });
}

test("zh: a layer too long for the clipboard is offered as a file, in full", async ({ page }) => {
  const errors = watchConsole(page);
  // 1 560 917 characters: more than the clipboard is asked to take, less than a file holds.
  await page.goto(`./?view=layers#q=${encodeURIComponent("收到")}&d=7`);
  await settled(page, 7);
  await expect(page.locator("#tail")).toBeVisible();
  await expect(page.locator("#file-cap")).toBeHidden();
  const shown = await onScreen(page);

  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await page.getByRole("button", { name: "复制全文", exact: true }).click();
  const toast = page.locator("#toast");
  await expect(toast).toContainText("剪贴板装不下");
  expect(await clipboard(page)).toBe("before");

  const offer = toast.getByRole("button", { name: "下载 TXT" });
  await expect(offer).toBeVisible();
  const file = await download(page, () => offer.click());
  expect(file.name).toBe("套娃词典-收到-第7层.txt");
  expect(file.text.startsWith(shown)).toBe(true);
  expect(Array.from(file.text.replace(/\s/g, "")).length).toBe(1_560_917);
  expect(file.text).not.toContain("TXT 已截断（");
  expect(errors).toEqual([]);
});

test("en: a layer too long for the clipboard is offered as a file, in full", async ({ page }) => {
  const errors = watchConsole(page);
  // 1 427 761 words.
  await page.goto(`./en/?view=layers#q=${encodeURIComponent("I'm sorry")}&d=6`);
  await settled(page, 6);
  await page.getByRole("button", { name: "Copy text", exact: true }).click();
  const toast = page.locator("#toast");
  await expect(toast).toContainText("more than a clipboard can hold");
  const file = await download(page, () => toast.getByRole("button", { name: "Download .txt" }).click());
  expect(file.name).toBe("unabridged-im-sorry-layer-6.txt");
  expect(file.text.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)?.length).toBe(1_427_761);
  expect(file.text).not.toContain(".txt truncated (");
  expect(errors).toEqual([]);
});

test.describe("past the size of a file", () => {
  test.skip(({ isMobile }) => isMobile, "an 18 MB file once is enough");

  test("zh: the file stops at its cap and says how much is left out", async ({ page }) => {
    // 86 891 059 characters at layer 9; a file holds 6 000 000.
    await page.goto(`./#q=${encodeURIComponent("收到")}&d=9`);
    await settled(page, 9);
    const save = page.getByRole("button", { name: "下载 TXT", exact: true });
    const note = "TXT 已截断（600万/8689万字）";
    await expect(page.locator("#file-cap")).toHaveText(note);
    await expect(save).toHaveAccessibleDescription(note);
    const file = await download(page, () => save.click());
    expect(file.name).toBe("套娃词典-收到-第9层.txt");
    const lines = file.text.trimEnd().split("\n");
    expect(lines.at(-1)).toBe(note);
    expect(Array.from(lines.slice(0, -1).join("").replace(/\s/g, "")).length).toBe(6_000_000);
  });

  test("en: the file stops at its cap and says how much is left out", async ({ page }) => {
    // 14 748 604 words at layer 7; a file holds 3 000 000.
    await page.goto(`./en/#q=${encodeURIComponent("I'm sorry")}&d=7`);
    await settled(page, 7);
    const save = page.getByRole("button", { name: "Download .txt", exact: true });
    const note = ".txt truncated (3 million / 14.7 million words)";
    await expect(page.locator("#file-cap")).toHaveText(note);
    await expect(save).toHaveAccessibleDescription(note);
    const file = await download(page, () => save.click());
    expect(file.name).toBe("unabridged-im-sorry-layer-7.txt");
    const lines = file.text.trimEnd().split("\n");
    expect(lines.at(-1)).toBe(note);
  });
});
