#!/usr/bin/env node
// Builds data/dict.tsv and data/manifest.json from the Chinese Wiktionary
// extract published by Wiktextract on kaikki.org.
//
//   node scripts/build-dict.mjs                 # uses .cache/raw/<dump>, downloads it if missing
//   node scripts/build-dict.mjs path/to/dump    # .jsonl or .jsonl.gz
//
// The raw dump is about 230 MB and never goes into git.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";

export const SOURCE_URL = "https://kaikki.org/zhwiktionary/raw-wiktextract-data.jsonl.gz";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DUMP = join(ROOT, ".cache", "raw", "raw-wiktextract-data.jsonl.gz");

/** Longest headword we keep. Longer proverbs never win a maximum match anyway. */
export const MAX_WORD_LENGTH = 8;
/** Definitions are trimmed to whole clauses within this many characters. */
export const MAX_DEF_LENGTH = 48;

const HAN = /[㐀-䶿一-鿿豈-﫿\u{20000}-\u{3134f}]/u;

// Tags that mean "not how people talk now" (tier 2).
const OLD_TAGS = new Set([
  "archaic",
  "literary",
  "obsolete",
  "dated",
  "Classical",
  "Classical-Chinese",
  "rare",
  "uncommon",
  "poetic",
  "no-gloss",
  "error-lua-timeout",
  "error-lua-exec",
]);

// Tags for regional languages other than Standard Mandarin (tier 2).
const DIALECT_TAGS = new Set([
  "Cantonese",
  "Min-Nan",
  "Hakka",
  "Hokkien",
  "Taiwanese",
  "Teochew",
  "Min-Dong",
  "Wu",
  "Puxian-Min",
  "Xiang",
  "Min-Bei",
  "Jin",
  "Gan",
  "Shanghai",
  "Taishanese",
  "Dongan",
  "Huizhou",
  "Southwestern-Mandarin",
  "Central-Plains-Mandarin",
  "Jilu-Mandarin",
  "Jianghuai-Mandarin",
  "Lanyin-Mandarin",
  "Jiaoliao-Mandarin",
  "Northern",
  "Southern-Pinghua",
  "Changsha",
  "Sixian",
  "Chengdu",
  "Fuzhou",
  "Xiamen",
  "Zhangzhou",
  "Jinan",
  "dialectal",
]);

// Raw (Chinese) labels with the same meaning as the tags above.
const OLD_RAW = [
  "古",
  "文言",
  "書面語",
  "书面语",
  "已棄用",
  "歷史詞典",
  "罕用",
  "主要用於歷史",
  "過時",
  "舊",
];
const DIALECT_RAW = [
  "話",
  "方言",
  "粵",
  "閩",
  "客家",
  "吳語",
  "贛語",
  "湘語",
  "晉語",
  "平話",
  "福建",
  "潮州",
];
// Usable, but a plainer sense is better if there is one (tier 1).
const REGIONAL_TAGS = new Set(["Taiwan", "Singapore", "Hong-Kong", "Malaysia", "Taiwanese-Mandarin"]);
const REGIONAL_RAW = ["香港", "澳門", "馬來西亞", "新加坡", "主要用於臺灣"];

// Senses that are technically definitions but say nothing about meaning.
const WEAK_GLOSS = [
  /^姓氏?$/,
  /^姓[。，]/,
  /^.{0,8}姓氏/,
  /^漢字部件/,
  /^汉字部件/,
  /轉寫用字|转写用字|用於音譯|用于音译/,
  /人名用字/,
  /^僅用於|^仅用于/,
  /可以是以下漢字的拼音/,
];

const XREF_TAIL =
  "的(?:另一種寫法|另一种写法|異體字|异体字|簡化字|简化字|簡體字|简体字|繁體字|繁体字|舊字形|旧字形|訛字|讹字|俗字|本字|古字|通假字|傳統異體字)";

/**
 * Classifies one Wiktextract sense.
 * Returns null for senses without text, otherwise
 *   { kind: "def", text, tier } or { kind: "xref", target, fallback, tier }.
 */
export function classifySense(sense, word = "") {
  const gloss = Array.isArray(sense.glosses) ? sense.glosses[0] : undefined;
  if (typeof gloss !== "string" || gloss.trim() === "") return null;
  const tags = Array.isArray(sense.tags) ? sense.tags : [];
  const raw = Array.isArray(sense.raw_tags) ? sense.raw_tags : [];

  let tier = 0;
  if (tags.some((t) => REGIONAL_TAGS.has(t)) || raw.some((r) => REGIONAL_RAW.some((k) => r.includes(k)))) {
    tier = 1;
  }
  if (
    tags.some((t) => OLD_TAGS.has(t) || DIALECT_TAGS.has(t)) ||
    raw.some((r) => OLD_RAW.some((k) => r.includes(k)) || DIALECT_RAW.some((k) => r.includes(k)))
  ) {
    tier = 2;
  }
  // "^‡" and "^⁜" are Wiktionary's markers for literary senses on character pages.
  if (/^\s*\^[‡⁜]/.test(gloss)) tier = 2;
  // Dialect labels written into the text: <方>, 〈方〉, ［方］
  if (/^\s*[<〈［[【]\s*方/.test(gloss)) tier = 2;
  if (/^\s*古同/.test(gloss)) tier = 2;

  const xref = parseCrossRef(gloss, sense);
  if (xref) return { kind: "xref", target: xref.target, fallback: xref.fallback, tier };

  const text = cleanGloss(gloss);
  if (!text) return null;
  // 向: "向" says nothing and would only loop on itself.
  if (word !== "" && text === word) return null;
  // A gloss that only repeats the headword, or names the etymological "original meaning".
  if (
    WEAK_GLOSS.some((re) => re.test(text)) ||
    text === word ||
    raw.some((r) => r.includes("本義") || r.includes("本义"))
  ) {
    tier = Math.max(tier, 1);
  }
  return { kind: "def", text, tier };
}

/** First Han-only word in a string such as "胁／脅" or "「錯」". */
function firstHanWord(s) {
  const m = /[㐀-鿿豈-﫿\u{20000}-\u{3134f}]+/u.exec(s);
  return m ? m[0] : null;
}

const XREF_RE = new RegExp(
  `^[\\^‡⁜\\s]*[「“]?([^「」“”()（）\\s]{1,12}?)[」”]?\\s*(?:[(（]([^)）]*)[)）])?${XREF_TAIL}`,
);

/**
 * Recognises "請見「X」", "同「X」", "X的另一種寫法" and Wiktextract's alt_of/form_of.
 * The fallback is an inline gloss such as 蹦 (“跳”)的另一種寫法 → 跳.
 */
export function parseCrossRef(gloss, sense = {}) {
  const g = gloss.replace(/__[A-Z]+__/g, "").trim();
  let m = /請見「([^」]+)」|请见「([^」]+)」/.exec(g);
  if (m) return { target: firstHanWord(m[1] ?? m[2]), fallback: null };
  m = /^(?:同|通|見|见|參見|参见|參看|参看|即|古同)\s*[「“"]([^」”"]+)[」”"]\s*[。.]?$/.exec(g);
  if (m) return { target: firstHanWord(m[1]), fallback: null };
  m = XREF_RE.exec(g);
  if (m) {
    const target = firstHanWord(m[1]);
    const inner = m[2] ?? "";
    const quoted = /“([^”]+)”/.exec(inner);
    if (target) return { target, fallback: quoted ? quoted[1] : null };
  }
  const tags = Array.isArray(sense.tags) ? sense.tags : [];
  if (tags.includes("alt-of") || tags.includes("form-of")) {
    const refs = [...(sense.alt_of ?? []), ...(sense.form_of ?? [])];
    for (const ref of refs) {
      if (typeof ref?.word === "string" && HAN.test(ref.word) && !/簡稱|简称|縮寫|缩写/.test(g)) {
        // "X之同義詞" and "X的另一種寫法" are references; abbreviations stay as text.
        if (/同義詞|同义词|寫法|写法|異體|异体/.test(g))
          return { target: firstHanWord(ref.word), fallback: null };
      }
    }
  }
  return null;
}

/** Strips markup, numbering, romanisation and examples from one gloss. */
export function cleanGloss(input) {
  let s = input.replace(/__[A-Z]+__/g, "");
  // Quotations from books are not definitions.
  if (/^\s*[#*]*\s*《[^》]+》[^：:]*[：:]/.test(s)) return "";
  // Keep the first non-empty line, minus list markers.
  const lines = s
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !/^=+.*=+$/.test(l));
  s = lines[0] ?? "";
  s = s.replace(/^[#*:;\s]+/, "");
  s = s.replace(/^\^[‡⁜]\s*/, "");
  s = s.replace(/^(?:\d{1,2}|[一二三四五六七八九十]{1,2})\s*[.、．)）]\s*/, "");
  s = s.replace(/^[（(]\s*\d{1,2}\s*[)）]\s*/, "");
  s = s.replace(/^[①-⑳❶-❿]\s*/, "");
  // Bracketed labels: <方>, 〈口〉, ［方］, 【謔稱】, [计算机科学], (同幸)
  s = s.replace(/^(?:[<〈［【[][^>〉］】\]]{1,8}[>〉］】\]]\s*)+/, "");
  s = s.replace(/^[(（]\s*(?:替代寫法|替代写法|同)[^)）]*[)）]\s*/, "");
  // Pronunciation notes up front: （kōng/ㄎㄨㄥ）, （ㄏㄠˇ，hǎo）
  s = s.replace(/^[(（][^)）]*[ㄅ-ㄩˇˋˊ˙ā-ǜ][^)）]*[)）]\s*/, "");
  // Wiki markup leftovers.
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
  s = s.replace(/\{\{[^}]*\}\}/g, "");
  s = s.replace(/'{2,}/g, "");
  s = s.replace(/<[^>]*>/g, "");
  // Romanisation in parentheses: (bù), (dīshì), (cat⁶), (ain3)
  s = s.replace(/\s*\((?=[^)]*[a-zà-ɏ])[A-Za-zà-ɏḀ-ỿ0-9⁰¹²³⁴⁵⁶⁷⁸⁹'’ -]+\)/g, "");
  s = s.replace(/\s*\([A-Za-zÀ-ɏḀ-ỿ'’ -]+,\s*“([^”]*)”\)/g, "（$1）");
  s = s.replace(/\s*\(“([^”]*)”\)/g, "（$1）");
  // Examples and usage notes. A quotation after a colon is an example too.
  s = s.replace(/[。；]?[^。；]*[：:]\s*[「“].*$/, "");
  s = s.replace(/\s*⇒.*$/, "");
  s = s.replace(/[。；;，,]?\s*(?:例|例如|例句|如|比如|用例|用法)\s*[：:].*$/, "");
  s = s.replace(/[。；;，,]?\s*(?:亦作|也作|或作|又作|亦稱|也稱|又稱|亦称|也称|又称)\s*[「“].*$/, "");
  s = s.replace(/[。；;]?\s*[（(]?(?:見|见|參見|参见)\s*[「“《][^。]*$/, "");
  // Remaining ASCII parentheses around Chinese text become full-width.
  s = s.replace(/\(([^()]*[㐀-鿿][^()]*)\)/g, "（$1）");
  // Whitespace: drop it next to CJK, collapse it elsewhere.
  s = s.replace(/\s+/g, " ");
  s = s.replace(/\s*([　-〿＀-￯㐀-鿿“”‘’「」『』])\s*/g, "$1");
  s = s.trim();
  s = trimLength(s);
  // Full-width parentheses become tortoise-shell brackets, as everywhere in the dictionary.
  s = s.replace(/（/g, "〔").replace(/）/g, "〕");
  s = s.replace(/^[，。；：、,.;:\s]+/, "");
  s = s.replace(/[，。；：、,.;:\s…]+$/, "");
  if (!HAN.test(s) && !/[A-Za-z]{2,}/.test(s)) return "";
  if (/^[.…。]+$/.test(s)) return "";
  if (/含[意义義]不確定|含[意义義]不确定/.test(s)) return "";
  return s;
}

/** Cuts a long definition at a clause boundary. */
function trimLength(s) {
  const chars = Array.from(s);
  if (chars.length <= MAX_DEF_LENGTH) return s;
  let cut = -1;
  for (let i = 0; i < MAX_DEF_LENGTH; i++) {
    if ("。；;".includes(chars[i])) cut = i;
  }
  if (cut < 0) {
    for (let i = 0; i < MAX_DEF_LENGTH; i++) {
      if ("，,、：:".includes(chars[i])) cut = i;
    }
  }
  if (cut < 8) cut = MAX_DEF_LENGTH;
  return chars.slice(0, cut).join("");
}

/** Picks the best sense: lowest tier first, definitions before references, then page order. */
export function pickSense(senses, word = "") {
  let best = null;
  for (const sense of senses) {
    const c = classifySense(sense, word);
    if (!c) continue;
    if (
      best === null ||
      c.tier < best.tier ||
      (c.tier === best.tier && c.kind === "def" && best.kind === "xref")
    ) {
      best = c;
    }
  }
  return best;
}

export function isUsableHeadword(word) {
  if (typeof word !== "string" || word === "") return false;
  if (!HAN.test(word)) return false;
  if (/[\s\t\n]/.test(word)) return false;
  return Array.from(word).length <= MAX_WORD_LENGTH;
}

/**
 * Turns raw Wiktextract entries into the final dictionary.
 *
 * @param {Iterable<object>} entries  raw lines, already JSON-parsed
 * @param {{ toSimplified: (s: string) => string, textToSimplified?: (s: string) => string }} opts
 */
export function buildDictionary(entries, opts) {
  const toSimp = opts.toSimplified;
  const textToSimp = opts.textToSimplified ?? toSimp;
  const stats = {
    zhEntries: 0,
    zhWords: 0,
    wordsWithGloss: 0,
    groups: 0,
    definitions: 0,
    aliases: 0,
    mergedTraditional: 0,
    droppedUnresolved: 0,
    singleChars: 0,
  };

  // 1. Collect senses per raw headword, in page order.
  const raw = new Map();
  for (const e of entries) {
    if (e?.lang_code !== "zh" || typeof e.word !== "string") continue;
    stats.zhEntries++;
    if (!isUsableHeadword(e.word)) continue;
    let list = raw.get(e.word);
    if (!list) {
      list = [];
      raw.set(e.word, list);
    }
    for (const s of e.senses ?? []) list.push(s);
  }
  stats.zhWords = raw.size;

  // 2. Pick one sense per raw headword and group by simplified form.
  const groups = new Map();
  for (const [word, senses] of raw) {
    const pick = pickSense(senses, word);
    if (!pick) continue;
    stats.wordsWithGloss++;
    const simp = toSimp(word);
    const candidate = { word, simp, native: simp === word, ...pick };
    let g = groups.get(simp);
    if (!g) {
      g = [];
      groups.set(simp, g);
    }
    g.push(candidate);
  }
  stats.groups = groups.size;

  // 3. Within a group: better tier first, then native simplified, then real definitions.
  const chosen = new Map();
  for (const [simp, cands] of groups) {
    const sorted = [...cands].sort(
      (a, b) =>
        a.tier - b.tier ||
        Number(b.native) - Number(a.native) ||
        Number(b.kind === "def") - Number(a.kind === "def"),
    );
    const best = sorted[0];
    if (cands.length > 1 && !best.native) stats.mergedTraditional++;
    chosen.set(simp, { ...best, alternatives: sorted.slice(1) });
  }

  // 4. Resolve references. A reference to a word with a definition becomes an alias.
  const result = new Map();
  const resolveDef = (start) => {
    const seen = new Set();
    let cur = start;
    for (let i = 0; i < 6 && cur !== undefined; i++) {
      if (seen.has(cur)) return null;
      seen.add(cur);
      const c = chosen.get(cur);
      if (!c) return null;
      if (c.kind === "def") return cur;
      const next = c.target ? toSimp(c.target) : undefined;
      if (next === cur) {
        // 错 → 錯 → 错: look at the other candidates of the same group.
        const alt = c.alternatives.find((a) => a.kind === "def");
        return alt ? cur : null;
      }
      cur = next;
    }
    return null;
  };

  for (const [simp, c] of chosen) {
    if (c.kind === "def") {
      result.set(simp, { text: textToSimp(c.text), src: c.word });
      continue;
    }
    const targetSimp = c.target ? toSimp(c.target) : undefined;
    let resolved = targetSimp && targetSimp !== simp ? resolveDef(targetSimp) : null;
    if (resolved === simp) resolved = null;
    if (resolved) {
      result.set(simp, { alias: resolved, src: c.word });
      continue;
    }
    // Same group, another candidate that has a real definition (e.g. 着 pointing at 著).
    const alt = c.alternatives.find((a) => a.kind === "def");
    if (alt) {
      result.set(simp, { text: textToSimp(alt.text), src: alt.word });
      continue;
    }
    if (c.fallback) {
      const text = cleanGloss(c.fallback);
      if (text) {
        result.set(simp, { text: textToSimp(text), src: c.word });
        continue;
      }
    }
    stats.droppedUnresolved++;
  }

  // Aliases must point at a real definition in the final map.
  for (const [w, e] of result) {
    if (e.alias !== undefined) {
      let target = e.alias;
      for (let i = 0; i < 6; i++) {
        const t = result.get(target);
        if (t === undefined || t.alias === undefined) break;
        target = t.alias;
      }
      const t = result.get(target);
      if (!t || t.alias !== undefined || target === w) {
        result.delete(w);
        stats.droppedUnresolved++;
      } else {
        e.alias = target;
      }
    }
  }

  for (const [w, e] of result) {
    if (e.alias !== undefined) stats.aliases++;
    else stats.definitions++;
    if (Array.from(w).length === 1) stats.singleChars++;
  }
  return { entries: result, stats };
}

/**
 * dict.tsv: one entry per line, sorted by code point.
 *   word<TAB>definition[<TAB>source page]
 *   word<TAB>=target[<TAB>source page]
 * The source page column appears only when the Wiktionary page title differs from the word.
 */
export function serialize(entries) {
  const words = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const lines = [];
  for (const w of words) {
    const e = entries.get(w);
    const body = e.alias !== undefined ? `=${e.alias}` : e.text.replace(/[\t\n\r]/g, " ");
    lines.push(e.src && e.src !== w ? `${w}\t${body}\t${e.src}` : `${w}\t${body}`);
  }
  return `${lines.join("\n")}\n`;
}

async function* readJsonLines(path) {
  let stream = createReadStream(path);
  if (path.endsWith(".gz")) stream = stream.pipe(createGunzip());
  const rl = createInterface({ input: stream, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of rl) {
    if (line.trim() === "") continue;
    yield JSON.parse(line);
  }
}

async function sha256(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function download(url, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`download failed: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
  return res.headers.get("last-modified");
}

async function main() {
  const arg = process.argv[2];
  const dumpPath = resolve(arg ?? DEFAULT_DUMP);
  let lastModified = null;
  if (!existsSync(dumpPath)) {
    if (arg) throw new Error(`no such file: ${dumpPath}`);
    lastModified = await download(SOURCE_URL, dumpPath);
  }
  const { default: OpenCC } = await import("opencc-js");
  const t2s = OpenCC.Converter({ from: "t", to: "cn" });
  const tw2s = OpenCC.Converter({ from: "tw", to: "cn" });

  // Keep only what the picker reads; the full zh slice is several GB as objects.
  const all = [];
  let lines = 0;
  for await (const e of readJsonLines(dumpPath)) {
    lines++;
    if (e.lang_code !== "zh") continue;
    const senses = [];
    for (const s of e.senses ?? []) {
      if (!Array.isArray(s.glosses) || s.glosses.length === 0) continue;
      senses.push({
        glosses: [s.glosses[0]],
        tags: s.tags,
        raw_tags: s.raw_tags,
        alt_of: s.alt_of,
        form_of: s.form_of,
      });
    }
    all.push({ lang_code: "zh", word: e.word, senses });
  }
  console.log(`read ${lines} lines, ${all.length} zh entries`);
  const { entries, stats } = buildDictionary(all, { toSimplified: t2s, textToSimplified: tw2s });
  const tsv = serialize(entries);

  const dataDir = join(ROOT, "data");
  mkdirSync(dataDir, { recursive: true });
  await writeFile(join(dataDir, "dict.tsv"), tsv);

  const openccPkg = JSON.parse(
    await readFile(join(ROOT, "node_modules", "opencc-js", "package.json"), "utf8"),
  );
  const dumpDate = lastModified ? new Date(lastModified) : statSync(dumpPath).mtime;
  const manifest = {
    source: SOURCE_URL,
    sourceLicense: "CC BY-SA 4.0",
    dumpDate: dumpDate.toISOString().slice(0, 10),
    dumpFile: dumpPath.split(/[\\/]/).pop(),
    dumpSha256: await sha256(dumpPath),
    builtAt: new Date().toISOString().slice(0, 10),
    converter: `opencc-js ${openccPkg.version} (t→cn for headwords, tw→cn for text)`,
    limits: { maxWordLength: MAX_WORD_LENGTH, maxDefinitionLength: MAX_DEF_LENGTH },
    counts: {
      ...stats,
      headwords: entries.size,
      dictBytes: Buffer.byteLength(tsv),
    },
  };
  await writeFile(join(dataDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify(manifest, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
