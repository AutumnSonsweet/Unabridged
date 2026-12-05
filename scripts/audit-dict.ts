// Lists the words that definitions lean on most, so supplement.tsv can cover
// the ones Wiktionary leaves empty or explains with an archaic sense.
//
//   node scripts/audit-dict.ts [limit]

import { readFileSync } from "node:fs";
import { parseDictionary } from "../src/worker/dict.ts";
import { Expander } from "../src/worker/expand.ts";

const limit = Number(process.argv[2] ?? 300);
const dict = parseDictionary(
  readFileSync(new URL("../data/dict.tsv", import.meta.url), "utf8"),
  readFileSync(new URL("../data/supplement.tsv", import.meta.url), "utf8"),
);
const ex = new Expander(dict);
const HAN = /\p{Script=Han}/u;

const wordFreq = new Map<number, number>();
const missing = new Map<string, number>();
for (let id = 0; id < dict.words.length; id++) {
  if (dict.alias[id] !== -1 || dict.defs[id] === "") continue;
  for (const t of ex.definitionTokens(id)) {
    if (typeof t === "number") wordFreq.set(t, (wordFreq.get(t) ?? 0) + 1);
    else for (const ch of t) if (HAN.test(ch)) missing.set(ch, (missing.get(ch) ?? 0) + 1);
  }
}

console.log(`# missing characters (used in definitions, no entry)`);
console.log(
  [...missing]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([c, n]) => `${c}${n}`)
    .join(" "),
);
console.log(`\n# most used words and their definitions`);
for (const [id, n] of [...wordFreq].sort((a, b) => b[1] - a[1]).slice(0, limit)) {
  const owner = dict.alias[id] !== -1 ? (dict.alias[id] as number) : id;
  const mark = dict.supplement[owner] ? "*" : " ";
  console.log(`${n}\t${mark}${dict.words[id]}\t${dict.defs[owner]}`);
}
