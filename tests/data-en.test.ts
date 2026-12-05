// Checks on the shipped English data, the English examples, and the static
// markup both pages carry before any script runs.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../src/ui/locale-en.ts";
import { MARK_LARGE, markFile, markMarkup } from "../src/ui/mark.ts";
import { Engine } from "../src/worker/engine.ts";
import { English } from "../src/worker/english.ts";
import { engineLayers, newestLayer, realEnglishDictionary, sampleLayers } from "./helpers.ts";

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("data/en/manifest.json", () => {
  const manifest = JSON.parse(read("data/en/manifest.json"));
  const lines = read("data/en/dict.tsv").trimEnd().split("\n");

  it("names the source, licence, date and checksum", () => {
    expect(manifest.source).toMatch(/^https:\/\/kaikki\.org\/dictionary\/English\//);
    expect(manifest.sourceLicense).toBe("CC BY-SA 4.0");
    expect(manifest.dumpDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(manifest.dumpSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("matches the file it describes, which stays under 3 MB gzipped", () => {
    expect(manifest.counts.shipped).toBe(lines.length);
    expect(manifest.counts.dictBytes).toBe(Buffer.byteLength(read("data/en/dict.tsv")));
    expect(manifest.counts.dictGzipBytes).toBeLessThan(3_000_000);
  });
});

describe("data/en/supplement.tsv", () => {
  const rows = read("data/en/supplement.tsv")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("#"))
    .map((l) => l.split("\t"));

  it("has one word and one definition per line, each word once, under 100 lines", () => {
    expect(rows.length).toBeLessThanOrEqual(100);
    const seen = new Set<string>();
    for (const row of rows) {
      expect(row).toHaveLength(2);
      const [word, def] = row as [string, string];
      expect(word).toBe(word.trim());
      expect(def.trim().length).toBeGreaterThan(0);
      expect(seen.has(word)).toBe(false);
      seen.add(word);
    }
  });

  it("is marked as ours on the page", () => {
    const d = realEnglishDictionary();
    const of = d.index.get("of") as number;
    expect(d.supplement[of]).toBe(1);
  });
});

describe("data/en/dict.tsv", () => {
  const rows = read("data/en/dict.tsv")
    .trimEnd()
    .split("\n")
    .map((l) => l.split("\t"));
  const heads = new Set(rows.map((r) => r[0]));

  it("has a word and a definition or a link on every line, each word once", () => {
    const keys = new Set<string>();
    for (const row of rows) {
      expect(row).toHaveLength(2);
      const [word, body] = row as [string, string];
      expect(word.length).toBeGreaterThan(0);
      expect(body.trim().length).toBeGreaterThan(0);
      const key = word.toLowerCase();
      expect(keys.has(key), word).toBe(false);
      keys.add(key);
    }
  });

  it("only links to words it has, and never to another link", () => {
    const linked = new Map(rows.filter((r) => r[1]?.startsWith("=")).map((r) => [r[0], r[1]?.slice(1)]));
    for (const [word, target] of linked) {
      expect(heads.has(target), `${word} → ${target}`).toBe(true);
      expect(linked.has(target as string), `${word} → ${target}`).toBe(false);
    }
  });

  it("has no bare numbers and no round brackets inside definitions", () => {
    for (const [word, body] of rows) {
      expect(/^\p{N}+$/u.test(word as string), word).toBe(false);
      if (!body?.startsWith("=")) expect(/[()]/.test(body ?? ""), word).toBe(false);
    }
  });
});

describe("the English examples", () => {
  const engine = new Engine(new English(realEnglishDictionary()));

  it("knows every word in them", () => {
    for (const word of ["I'm", "sorry", "got", "it", "you", "up", "no", "worries", "fine", "the"]) {
      expect(engine.lookup(word), word).not.toBeNull();
    }
  });

  it.each([
    ["I'm sorry", 2],
    ["Got it", 2],
    ["You up?", 2],
    ["No worries", 2],
  ])("%s expands, counts every word, and finds a loop", (text, words) => {
    const r = newestLayer(engine, text, 2, 100_000);
    expect(r.inputLength).toBe(words);
    expect(BigInt(r.total)).toBeGreaterThan(50n);
    expect(r.truncated).toBe(false);
    expect(BigInt(r.text.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)?.length ?? 0)).toBe(
      BigInt(r.total),
    );
    expect(r.cycles.some((c) => c.path !== null)).toBe(true);
  });

  it("sends got to get, and get comes back to itself", () => {
    expect(engine.lookup("got")?.via).toBeTruthy();
    const r = newestLayer(engine, "Got it", 1, 1000);
    const got = r.cycles.find((c) => c.word === "Got");
    expect(got?.path?.[0]).toBe("get");
    expect(got?.path?.at(-1)).toBe("get");
  });
});

describe("the sample on the English first screen", () => {
  it("is what the layers view draws for Fine at depth 2", () => {
    const html = readFileSync(new URL("../en/index.html", import.meta.url), "utf8");
    const sample = sampleLayers(html);
    expect(sample).toHaveLength(3);
    expect(sample).toEqual(engineLayers(new Engine(new English(realEnglishDictionary())), "Fine", 2, en));
  });
});

describe("static markup", () => {
  const BRAND = {
    zh: { title: "套娃词典", name: "套娃词典", tagline: "一本越查越厚的词典。" },
    en: {
      title: "Unabridged",
      name: "Unabridged",
      tagline: "A dictionary that gets thicker the more you look up.",
    },
  };

  it.each([
    ["index.html", "zh"],
    ["en/index.html", "en"],
  ] as const)("%s carries the mark, name and tagline before any script runs", (file, lang) => {
    const html = read(file);
    const text = BRAND[lang];
    expect(html).not.toMatch(/data-(layout|title|icon)=/);
    expect(html).toContain(`<title>${text.title}</title>`);
    expect(html).toContain(`${markMarkup(MARK_LARGE)}</svg>`);
    expect(html).toContain(`<span class="name" id="brand-name">${text.name}</span>`);
    expect(html).toContain(`<p class="lede" id="tagline">${text.tagline}</p>`);
  });

  it("ships the mark as the favicon", () => {
    expect(read("public/icon.svg")).toBe(markFile("small", "Unabridged"));
  });

  const SITE = "https://autumnsonsweet.github.io/Unabridged/";
  const meta = (html: string, key: string) =>
    html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];
  /** Width and height from a PNG's IHDR chunk. */
  const pngSize = (path: string) => {
    const b = readFileSync(new URL(`../${path}`, import.meta.url));
    expect(b.subarray(1, 4).toString("latin1")).toBe("PNG");
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };

  it.each([
    ["index.html", `${SITE}`, "zh_CN", "public/og.png"],
    ["en/index.html", `${SITE}en/`, "en_US", "public/en/og.png"],
  ])("%s has absolute share-card URLs, its locale and both alternates", (file, url, locale, card) => {
    const html = read(file);
    expect(html).toContain(`<link rel="canonical" href="${url}" />`);
    expect(html).toContain(`<link rel="alternate" hreflang="zh-CN" href="${SITE}" />`);
    expect(html).toContain(`<link rel="alternate" hreflang="en" href="${SITE}en/" />`);
    expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="${SITE}" />`);
    expect(html).toContain(`<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`);
    expect(meta(html, "og:url")).toBe(url);
    expect(meta(html, "og:locale")).toBe(locale);
    expect(meta(html, "og:image")).toBe(`${url}og.png`);
    expect(meta(html, "twitter:image")).toBe(`${url}og.png`);
    expect(meta(html, "twitter:card")).toBe("summary_large_image");
    expect(meta(html, "og:image:alt")).toBeTruthy();
    // The card is where the URL says once public/ is copied under the site root.
    expect(`${SITE}${card.replace(/^public\//, "")}`).toBe(`${url}og.png`);
    expect(pngSize(card)).toEqual([1200, 630]);
  });

  it("has a 180px touch icon", () => {
    expect(pngSize("public/apple-touch-icon.png")).toEqual([180, 180]);
  });

  it("links each page to the other", () => {
    expect(read("index.html")).toMatch(/<a class="lang-switch" href="\.\/en\/"/);
    expect(read("en/index.html")).toMatch(/<a class="lang-switch" href="\.\.\/"/);
  });
});
