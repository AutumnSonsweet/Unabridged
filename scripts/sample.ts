// Prints an expansion in the terminal, for checking how examples read.
//
//   node scripts/sample.ts 我错了 3 [cap] [view] [open]
//   node scripts/sample.ts "I'm sorry" 3 [cap]       (Latin letters pick the English dictionary)
//   node scripts/sample.ts 我错了 3 1200 layers      (tele by default)
//   node scripts/sample.ts 我错了 1 1200 tele "1:0(2:0)"

import { readFileSync } from "node:fs";
import { DEFAULT_VIEW, isView } from "../src/protocol.ts";
import { parseDictionary } from "../src/worker/dict.ts";
import { Engine } from "../src/worker/engine.ts";
import { English } from "../src/worker/english.ts";

const text = process.argv[2] ?? "我错了";
const depth = Number(process.argv[3] ?? 2);
const cap = Number(process.argv[4] ?? 1200);
const view = isView(process.argv[5]) ? process.argv[5] : DEFAULT_VIEW;
const read = (path: string) => readFileSync(new URL(`../data/${path}`, import.meta.url), "utf8");
const english = /[A-Za-z]/.test(text);
const engine = english
  ? new Engine(new English(parseDictionary(read("en/dict.tsv"), read("en/supplement.tsv"))))
  : new Engine(parseDictionary(read("dict.tsv"), read("supplement.tsv")));
const r = engine.expand(1, { text, depth, view, open: process.argv[6] ?? "" }, cap);
const p = r.payload;
if (p.view === "layers") for (const l of p.layers) console.log(`\n[${l.depth}] ${l.total}\n${l.text}`);
if (p.view === "tele") console.log(JSON.stringify(p.items));
console.log(`\n${r.total} ${english ? "words" : "字"}`);
for (const c of r.cycles) console.log(`${c.word}: ${c.path ? c.path.join(" → ") : "no loop"}`);
console.log(`length ${r.timing.lengthMs.toFixed(1)} ms, render ${r.timing.renderMs.toFixed(1)} ms`);
