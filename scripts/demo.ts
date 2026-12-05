// Rewrites the sample on each page's first screen (<figure id="demo">) from the
// shipped dictionary, so it is exactly what the layers view draws. Run it after
// the data changes; tests/data.test.ts and tests/data-en.test.ts check that it was.
//
//   node scripts/demo.ts
//
// Then run scripts/brand-assets.ts: the share cards copy the sample too.

import { readFileSync, writeFileSync } from "node:fs";
import type { Locale } from "../src/ui/locale.ts";
import { en } from "../src/ui/locale-en.ts";
import { zh } from "../src/ui/locale-zh.ts";
import { segments } from "../src/ui/views/layers.ts";
import { parseDictionary } from "../src/worker/dict.ts";
import { Engine } from "../src/worker/engine.ts";
import { English } from "../src/worker/english.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const SAMPLES: { page: string; text: string; depth: number; locale: Locale; engine: () => Engine }[] = [
  {
    page: "index.html",
    text: "在吗",
    depth: 2,
    locale: zh,
    engine: () => new Engine(parseDictionary(read("data/dict.tsv"), read("data/supplement.tsv"))),
  },
  {
    page: "en/index.html",
    text: "Fine",
    depth: 2,
    locale: en,
    engine: () =>
      new Engine(new English(parseDictionary(read("data/en/dict.tsv"), read("data/en/supplement.tsv")))),
  },
];

const escapeHtml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

for (const { page, text, depth, locale, engine } of SAMPLES) {
  const r = engine().expand(1, { text, depth, view: "layers" }, 5000);
  if (r.payload.view !== "layers") throw new Error("not the layers view");
  const sections = r.payload.layers.map((layer) => {
    const head = `<span class="layer-k">${escapeHtml(locale.t.layer(layer.depth))}</span><span class="layer-n">${escapeHtml(locale.t.units(BigInt(layer.total)))}</span>`;
    const body = segments(layer, r)
      .map((s) =>
        s.from === null
          ? escapeHtml(s.text)
          : `<span class="from ${s.alt ? "b" : "a"}" data-from="${escapeHtml(s.from)}">${escapeHtml(s.text)}</span>`,
      )
      .join("");
    return [
      `              <section class="layer">`,
      `                <p class="layer-head">${head}</p>`,
      `                <p class="layer-text">${body}</p>`,
      `              </section>`,
    ].join("\n");
  });
  const figure = [
    `<figure class="demo" id="demo">`,
    `            <div class="layers demo-layers">`,
    ...sections,
    `            </div>`,
    `          </figure>`,
  ].join("\n");
  const html = read(page);
  const next = html.replace(/<figure class="demo" id="demo">[\s\S]*?<\/figure>/, figure);
  if (next === html) console.log(`${page}: unchanged`);
  else {
    writeFileSync(new URL(`../${page}`, import.meta.url), next);
    console.log(`${page}: rewritten`);
  }
}
