import { readFileSync } from "node:fs";
import type { Locale } from "../src/ui/locale.ts";
import { segments } from "../src/ui/views/layers.ts";
import { type Dictionary, parseDictionary } from "../src/worker/dict.ts";
import type { Engine } from "../src/worker/engine.ts";

/** A dictionary from inline TSV lines. */
export function dictOf(lines: string[], supplement: string[] = []): Dictionary {
  return parseDictionary(`${lines.join("\n")}\n`, supplement.join("\n"));
}

let real: Dictionary | null = null;

/** The shipped dictionary, parsed once per test file. */
export function realDictionary(): Dictionary {
  if (!real) {
    real = parseDictionary(
      readFileSync(new URL("../data/dict.tsv", import.meta.url), "utf8"),
      readFileSync(new URL("../data/supplement.tsv", import.meta.url), "utf8"),
    );
  }
  return real;
}

let realEn: Dictionary | null = null;

/** The shipped English dictionary, parsed once per test file. */
export function realEnglishDictionary(): Dictionary {
  if (!realEn) {
    realEn = parseDictionary(
      readFileSync(new URL("../data/en/dict.tsv", import.meta.url), "utf8"),
      readFileSync(new URL("../data/en/supplement.tsv", import.meta.url), "utf8"),
    );
  }
  return realEn;
}

/** The layers view of an expansion, with the newest layer's text at the top level. */
export function newestLayer(engine: Engine, text: string, depth: number, cap: number) {
  const r = engine.expand(1, { text, depth, view: "layers" }, cap);
  if (r.payload.view !== "layers") throw new Error("not the layers view");
  const layer = r.payload.layers[r.payload.layers.length - 1];
  if (!layer) throw new Error("no layers");
  return { ...r, text: layer.text, shown: layer.shown, truncated: layer.truncated };
}

const decodeEntities = (s: string) =>
  s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

interface SampleLayer {
  head: string[];
  segs: { from: string; alt: boolean; text: string }[];
}

/** The layers of the sample on a page's first screen, as the markup has them. */
export function sampleLayers(html: string): SampleLayer[] {
  const demo = html.match(/<figure class="demo" id="demo">([\s\S]*?)<\/figure>/)?.[1] ?? "";
  return [...demo.matchAll(/<section class="layer">([\s\S]*?)<\/section>/g)].map(([, body = ""]) => ({
    head: [...body.matchAll(/<span class="layer-[kn]">(.*?)<\/span>/g)].map((m) =>
      decodeEntities(m[1] ?? ""),
    ),
    segs: [...body.matchAll(/<span class="from (a|b)" data-from="(.*?)">(.*?)<\/span>/g)].map((m) => ({
      alt: m[1] === "b",
      from: decodeEntities(m[2] ?? ""),
      text: decodeEntities(m[3] ?? ""),
    })),
  }));
}

/** The same, as the layers view would draw it from the engine. */
export function engineLayers(engine: Engine, text: string, depth: number, locale: Locale): SampleLayer[] {
  const r = engine.expand(1, { text, depth, view: "layers" }, 5000);
  if (r.payload.view !== "layers") throw new Error("not the layers view");
  return r.payload.layers.map((layer) => ({
    head: [locale.t.layer(layer.depth), locale.t.units(BigInt(layer.total))],
    segs: segments(layer, r).flatMap((s) =>
      s.from === null ? [] : [{ from: s.from, alt: s.alt, text: s.text }],
    ),
  }));
}
