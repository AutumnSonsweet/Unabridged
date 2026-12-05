#!/usr/bin/env node
// Builds data/en/dict.tsv and data/en/manifest.json from the English
// Wiktionary extract published by Wiktextract on kaikki.org.
//
//   node scripts/build-dict-en.mjs                 # uses .cache/raw/<dump>, downloads it if missing
//   node scripts/build-dict-en.mjs path/to/dump    # .jsonl or .jsonl.gz
//
// The raw dump is about 530 MB gzipped (3.4 GB as text) and never goes into git.
// It is read as a stream; nothing but the chosen senses is kept in memory.
//
// What ships is a pruned dictionary: the most used words, ranked by how often
// they occur in Wiktionary's own definitions and usage examples, plus every
// word their definitions lead to, so the expansion rarely runs into a word it
// cannot open. Inflections the page can work out by itself (cats → cat,
// worried → worry) are left out; irregular ones (went → go) stay as links.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";
import { countWords, normalise, resolveKey, wordPattern } from "../src/worker/english.ts";

export const SOURCE_URL = "https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DUMP = join(ROOT, ".cache", "raw", "kaikki.org-dictionary-English.jsonl.gz");

/** Definitions longer than this are cut at a clause boundary. */
export const MAX_DEF_WORDS = 18;
/** Headwords ranked by use that seed the dictionary before definitions pull in the rest. */
export const SEED_SIZE = 60_000;
/** Hard ceiling on entries with a definition, so the shipped file stays small. */
export const MAX_DEFINITIONS = 72_000;

const WORD = "[\\p{L}\\p{M}\\p{N}]+(?:['’][\\p{L}\\p{M}\\p{N}]+)*";
const HEADWORD = new RegExp(`^${WORD}(?:-${WORD}){0,2}$`, "u");

// The first sense that is none of these wins.
const OLD_TAGS = new Set(["archaic", "obsolete", "dated", "rare", "no-gloss", "error-unknown-tag"]);
const OLD_TEXT = /\b(?:archaic|obsolete|dated|rare)\b/i;
// Usable, but anything else is better.
const AVOID_TAGS = new Set([
  "offensive",
  "slur",
  "derogatory",
  "vulgar",
  "ethnic",
  "misspelling",
  "nonstandard",
  "dialectal",
  "Singlish",
  "Manglish",
  "Geordie",
  "Scotland",
  "Ireland",
  "Caribbean",
  "Early",
  "Middle",
]);
// Links that borrow the target's definition. Abbreviations and contractions keep their own text.
const LINK_OFF = new Set(["abbreviation", "contraction", "initialism", "acronym", "clipping", "ellipsis"]);
const INFLECTION = new Set([
  "past",
  "participle",
  "plural",
  "present",
  "third-person",
  "comparative",
  "superlative",
  "gerund",
]);
// Parts of speech that name the letter rather than the word.
const LETTER_POS = new Set(["character", "letter", "symbol", "punct"]);

/**
 * Bare numbers ("1", "100") are not looked up: English Wiktionary files the
 * numerals under Translingual, so its English entries for them are slang
 * ("100": "yes") and would stand in for the number in every definition.
 */
const NUMBER = /^\p{N}+$/u;

export function isUsableHeadword(word) {
  return typeof word === "string" && word.length <= 30 && HEADWORD.test(word) && !NUMBER.test(word);
}

function isSingleWord(word) {
  return typeof word === "string" && HEADWORD.test(word);
}

/** 0 for ordinary words, 1 for proper names, 2 for letters, symbols and Roman numerals. */
export function posRank(pos, word, gloss = "") {
  if (LETTER_POS.has(pos)) return 2;
  if (pos === "num" && (Array.from(word).length === 1 || /^[IVXLCDM]+$/i.test(word))) return 2;
  if (/^The name of the .*\bletter\b/.test(gloss)) return 2;
  if (pos === "name") return 1;
  return 0;
}

/** Group headings such as "Senses referring to subjective quality" or "Terms relating to animals". */
const HEADING =
  /^(?:Senses?|Terms?|Meanings?)\s+(?:referring|relating|related|pertaining|denoting|describing)\b/i;

/** Picks the line of a nested gloss that reads as a definition. */
export function glossText(glosses) {
  const first = glosses[0];
  if (typeof first !== "string") return "";
  const t = first.trim();
  if (HEADING.test(t) && typeof glosses[1] === "string") return glosses[1];
  if (t.endsWith(":")) {
    const head = t.slice(0, -1).trim();
    const child = glosses[1];
    if (
      typeof child === "string" &&
      (/^(?:As|In|With|When|Of|Followed|Preceded|Used)\b/.test(head) || countWords(head) < 2)
    ) {
      return child;
    }
    return head;
  }
  return t;
}

const TRAILING_NOTE =
  /\s*\((?:[A-Z]|see\b|contrast\b|compare\b|cf\b|e\.g\.|i\.e\.|especially\b|usually\b|often\b|chiefly\b|originally\b|replacing\b|also\b|now\b|mainly\b)[^()]*\)\s*\.?\s*$/;
/** Wiktionary's note on which senses a gloss covers, "(in all senses)", "(all etymologies and senses)": not part of the meaning. */
const SENSE_NOTE = /\s*\((?:in )?(?:all |various )?(?:[a-z]+ (?:and )?)?senses\)/gi;
const STOP_TAIL = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "that",
  "which",
  "who",
  "such",
  "but",
  "into",
  "its",
  "their",
  "his",
  "her",
  "is",
  "are",
  "be",
  "being",
  "not",
  "e.g",
  "i.e",
]);

/** Keeps square brackets paired after a cut. */
function balance(s) {
  let depth = 0;
  for (const ch of s) {
    if (ch === "[") depth++;
    else if (ch === "]") depth = Math.max(0, depth - 1);
  }
  if (depth === 0) return s;
  const open = s.lastIndexOf("[");
  return s.slice(0, open).trim();
}

/** Prefix of `s` holding the first `n` words, ending right after the n-th word. */
function firstWords(s, n) {
  const re = wordPattern();
  let end = 0;
  let k = 0;
  for (let m = re.exec(s); m !== null; m = re.exec(s)) {
    if (++k > n) break;
    end = m.index + m[0].length;
  }
  return s.slice(0, end);
}

/** Cuts a long definition at the last clause boundary that fits, or after a whole word. */
export function trimDefinition(s, max = MAX_DEF_WORDS) {
  if (countWords(s) <= max) return s;
  const fits = (i) => countWords(s.slice(0, i)) <= max;
  for (const marks of [";", ":", ",", "—–"]) {
    let cut = -1;
    for (let i = 0; i < s.length; i++) {
      if (marks.includes(s[i] ?? "") && fits(i) && countWords(s.slice(0, i)) >= 3) cut = i;
    }
    if (cut > 0) return balance(s.slice(0, cut).trim());
  }
  let out = firstWords(s, max);
  for (;;) {
    const m = /[\s,;:]+([\p{L}\p{M}\p{N}'’.]+)$/u.exec(out);
    if (!m || !STOP_TAIL.has((m[1] ?? "").toLowerCase()) || countWords(out) <= 3) break;
    out = out.slice(0, m.index);
  }
  return balance(out.replace(/[\s,;:]+$/, ""));
}

/** Plain text of one gloss: no notes, square brackets only, no full stop. */
export function cleanGloss(input, max = MAX_DEF_WORDS) {
  if (typeof input !== "string") return "";
  let s = input
    .replace(/[\t\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  s = s
    .replace(/^\.{3}|\.{3}$/g, "")
    .replace(/…$/, "")
    .trim();
  for (let i = 0; i < 2; i++) {
    const before = s;
    s = s.replace(TRAILING_NOTE, "").trim();
    if (countWords(s) < 2) {
      s = before;
      break;
    }
  }
  s = s.replace(SENSE_NOTE, "");
  // Round brackets become square ones, as everywhere in the dictionary.
  s = s.replace(/\(/g, "[").replace(/\)/g, "]");
  s = s.replace(/\s+([,;:.!?\]])/g, "$1").replace(/\[\s+/g, "[");
  s = s.replace(/[\s.:;,]+$/, "");
  s = trimDefinition(s, max);
  s = s.replace(/[\s.:;,]+$/, "");
  if (s.startsWith("=")) s = s.slice(1).trim();
  if (countWords(s) === 0) return "";
  return s;
}

/** The word a sense sends you to, when it only says "past of go" or "alternative spelling of colour". */
export function linkTarget(sense) {
  const tags = Array.isArray(sense.tags) ? sense.tags : [];
  if (tags.some((t) => LINK_OFF.has(t))) return null;
  if (tags.includes("form-of") && tags.some((t) => INFLECTION.has(t))) {
    const w = sense.form_of?.[0]?.word;
    if (isSingleWord(w)) return w;
  }
  if (tags.includes("alt-of")) {
    const w = sense.alt_of?.[0]?.word;
    if (isSingleWord(w)) return w;
  }
  return null;
}

/**
 * Classifies one Wiktextract sense.
 * Returns null for senses without text, otherwise
 *   { kind: "def", text, tier } or { kind: "link", target, text, tier, inflection }.
 */
export function classifySense(sense) {
  const glosses = Array.isArray(sense.glosses) ? sense.glosses : [];
  if (glosses.length === 0) return null;
  // A group heading with nothing under it ("Terms relating to animals.") is not a sense.
  if (glosses.length === 1 && HEADING.test(glosses[0] ?? "")) return null;
  const tags = Array.isArray(sense.tags) ? sense.tags : [];
  const notes = [...(Array.isArray(sense.raw_tags) ? sense.raw_tags : []), sense.qualifier ?? ""];
  let tier = 0;
  if (tags.some((t) => AVOID_TAGS.has(t))) tier = 1;
  if (tags.some((t) => OLD_TAGS.has(t) || t.startsWith("error-")) || notes.some((n) => OLD_TEXT.test(n))) {
    tier = 2;
  }
  const text = cleanGloss(glossText(glosses));
  const target = linkTarget(sense);
  if (target) {
    return { kind: "link", target, text, tier, inflection: tags.includes("form-of") };
  }
  if (!text) return null;
  return { kind: "def", text, tier };
}

const rankOf = (c) => c.tier + (c.kind === "def" && c.shadowed ? 0.5 : 0);

/** Order of preference: tier, then part of speech (letters last), then position on the page. */
export function compareSenses(a, b) {
  return rankOf(a) - rankOf(b) || a.posRank - b.posRank || a.order - b.order;
}

export function createCollector() {
  return { words: new Map() };
}

/**
 * Keeps the candidate senses of each headword as the dump streams past: only
 * the first of each part of speech, kind and tier, since a later one of the
 * same sort can never win.
 */
export function collect(collector, entry) {
  const word = entry?.word;
  if (!isUsableHeadword(word) || !Array.isArray(entry.senses)) return;
  let w = collector.words.get(word);
  if (!w) {
    w = { cands: [], order: 0, inflectedPos: new Set(), best: null, bestDef: null };
    collector.words.set(word, w);
  }
  for (const sense of entry.senses) {
    const c = classifySense(sense);
    if (!c) continue;
    c.pos = entry.pos;
    c.posRank = posRank(entry.pos, word, sense.glosses?.[0] ?? "");
    c.order = w.order++;
    if (c.kind === "link" && c.inflection && c.tier === 0) w.inflectedPos.add(entry.pos);
    if (!w.cands.some((d) => d.pos === c.pos && d.kind === c.kind && d.tier === c.tier)) w.cands.push(c);
  }
}

/**
 * Picks each headword's sense. A plain definition loses to an inflection link
 * of the same part of speech, so "got" is the past of "get" rather than
 * "expressing obligation", while "meaning" stays a noun.
 */
export function finish(collector) {
  for (const w of collector.words.values()) {
    w.best = null;
    w.bestDef = null;
    for (const c of w.cands) {
      c.shadowed = c.kind === "def" && w.inflectedPos.has(c.pos);
      if (!w.best || compareSenses(c, w.best) < 0) w.best = c;
      if (c.kind === "def" && (!w.bestDef || compareSenses(c, w.bestDef) < 0)) w.bestDef = c;
    }
  }
  return collector.words;
}

/** Word counts in glosses and examples, the ranking signal. */
export function countText(text, freq) {
  if (typeof text !== "string") return;
  for (const m of text.matchAll(wordPattern())) {
    const k = normalise(m[0]);
    if (k.length <= 24) freq.set(k, (freq.get(k) ?? 0) + 1);
  }
}

export function countEntry(entry, freq) {
  for (const s of entry?.senses ?? []) {
    for (const g of s.glosses ?? []) countText(g, freq);
    for (const x of s.examples ?? []) countText(x?.text, freq);
  }
}

/**
 * From the best sense per headword to the shipped dictionary.
 *
 * @param {Map<string, any>} words   collector.words
 * @param {Map<string, number>} freq  word counts
 * @param {{ seed?: number, maxDefinitions?: number, keep?: string[] }} opts
 */
export function buildDictionary(words, freq, opts = {}) {
  const seedSize = opts.seed ?? SEED_SIZE;
  const maxDefs = opts.maxDefinitions ?? MAX_DEFINITIONS;
  const stats = {
    headwords: words.size,
    keys: 0,
    linksResolved: 0,
    linksFellBack: 0,
    dropped: 0,
    seeded: 0,
    reachedByDefinitions: 0,
    regularFormsLeftOut: 0,
    definitions: 0,
    links: 0,
  };

  // 1. One headword per lookup key. Lower case wins a tie, so "may" is not the month,
  //    but "I" beats "i" because the letter ranks below the pronoun.
  const groups = new Map();
  for (const [word, w] of words) {
    if (!w.best) continue;
    const key = normalise(word);
    let g = groups.get(key);
    if (!g) {
      g = [];
      groups.set(key, g);
    }
    g.push({ word, w });
  }
  const tierOf = (c) => c.tier + (c.kind === "def" && c.shadowed ? 0.5 : 0);
  const chosen = new Map();
  for (const [key, g] of groups) {
    g.sort(
      (a, b) =>
        tierOf(a.w.best) - tierOf(b.w.best) ||
        a.w.best.posRank - b.w.best.posRank ||
        Number(a.word !== key) - Number(b.word !== key) ||
        Number(a.w.best.kind !== "def") - Number(b.w.best.kind !== "def") ||
        (a.word < b.word ? -1 : 1),
    );
    chosen.set(key, g);
  }
  stats.keys = chosen.size;
  const has = (k) => chosen.has(k);

  // 2. Resolve links to a key with a real definition.
  const entries = new Map();
  const defOf = (g) => {
    for (const { word, w } of g)
      if (w.bestDef) return { head: word, text: w.bestDef.text, tier: w.bestDef.tier };
    return null;
  };
  for (const [key, g] of chosen) {
    // "ok" only says "see OK": skip spellings that point back at their own key.
    let picked = null;
    for (const { word, w } of g) {
      const c = w.best;
      if (c.kind === "def") {
        picked = { head: word, text: c.text, tier: c.tier };
        break;
      }
      const target = resolveKey(c.target, has);
      if (target && target !== key) {
        picked = { head: word, link: target, tier: c.tier, fallback: c.text };
        break;
      }
    }
    if (!picked) {
      const c = g[0].w.best;
      picked = defOf(g) ?? (c.text ? { head: g[0].word, text: c.text, tier: c.tier } : null);
    }
    if (picked) entries.set(key, picked);
    else stats.dropped++;
    if (process.env.DEBUG_WORDS?.split(",").includes(key)) {
      console.log(
        key,
        JSON.stringify(g.map(({ word, w }) => ({ word, best: w.best }))),
        "→",
        JSON.stringify(picked),
      );
    }
  }
  // Follow link chains to a definition; give up on loops.
  const ownerOf = (key) => {
    let k = key;
    for (let i = 0; i < 6; i++) {
      const e = entries.get(k);
      if (!e) return null;
      if (e.text !== undefined) return k;
      k = e.link;
      if (k === key) return null;
    }
    return null;
  };
  for (const [key, e] of entries) {
    if (e.link === undefined) continue;
    const owner = ownerOf(key);
    if (owner && owner !== key) {
      e.link = owner;
      stats.linksResolved++;
    } else if (e.fallback) {
      entries.set(key, { head: e.head, text: e.fallback, tier: e.tier });
      stats.linksFellBack++;
    } else {
      entries.delete(key);
      stats.dropped++;
    }
  }
  const exists = (k) => entries.has(k);

  // 3. Rank keys by use, counting every inflection towards its base form.
  const score = new Map();
  for (const [form, n] of freq) {
    const k = resolveKey(form, exists);
    if (k) score.set(k, (score.get(k) ?? 0) + n);
  }
  const ranked = [...entries.keys()].sort(
    (a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || a.length - b.length || (a < b ? -1 : 1),
  );

  // 4. Seed with the most used words, then pull in whatever their definitions mention.
  const kept = new Set();
  let defs = 0;
  const queue = [];
  const take = (k) => {
    if (kept.has(k)) return;
    const e = entries.get(k);
    if (!e) return;
    if (e.text !== undefined) {
      if (defs >= maxDefs) return;
      defs++;
    }
    kept.add(k);
    queue.push(k);
  };
  for (const k of opts.keep ?? []) {
    const r = resolveKey(k, exists);
    if (r) take(r);
  }
  // Words only old books use (aboue, againe) and numbers (1960's) do not seed; a definition can still pull them in.
  for (const k of ranked) {
    if (kept.size >= seedSize) break;
    const e = entries.get(k);
    if (e.tier >= 2 || /\p{N}/u.test(k)) continue;
    take(k);
  }
  stats.seeded = kept.size;
  for (let i = 0; i < queue.length; i++) {
    const e = entries.get(queue[i]);
    if (e.link !== undefined) {
      take(e.link);
      continue;
    }
    for (const k of definitionKeys(e.text, exists)) take(k);
  }
  stats.reachedByDefinitions = kept.size - stats.seeded;

  // 5. Leave out links the lemmatiser finds by itself.
  const out = new Map();
  for (const k of kept) out.set(k, entries.get(k));
  const ownerIn = (map, key) => {
    let k = key;
    for (let i = 0; i < 6; i++) {
      const e = map.get(k);
      if (!e) return null;
      if (e.text !== undefined) return k;
      k = e.link;
    }
    return null;
  };
  const resolveIn = (map, word) => {
    const k = resolveKey(word, (x) => map.has(x));
    return k ? ownerIn(map, k) : null;
  };
  const droppable = new Set();
  for (const [k, e] of out) {
    if (e.link === undefined) continue;
    const without = (x) => x !== k && out.has(x) && out.get(x).text !== undefined;
    const r = resolveKey(k, without);
    if (r === e.link) droppable.add(k);
  }
  for (const k of droppable) out.delete(k);
  // Check against the final set; put back any that now resolve elsewhere.
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (const k of droppable) {
      if (out.has(k)) continue;
      if (resolveIn(out, k) !== entries.get(k).link) {
        out.set(k, entries.get(k));
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const k of droppable) if (!out.has(k)) stats.regularFormsLeftOut++;

  // 6. Sentence case: "Of a person, sorry" reads better as "of a person, sorry" in running text.
  const result = new Map();
  for (const [k, e] of out) {
    if (e.text !== undefined) {
      result.set(k, { head: e.head, text: lowerFirst(e.text, entries) });
      stats.definitions++;
    } else {
      result.set(k, { head: e.head, link: out.get(e.link)?.head ?? entries.get(e.link).head });
      stats.links++;
    }
  }
  return { entries: result, stats, score };
}

/** Keys of the dictionary words in a definition, as the page will find them. */
export function definitionKeys(text, exists) {
  const keys = [];
  const matches = [...text.matchAll(wordPattern())];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const next = matches[i + 1];
    if (next && text[m.index + m[0].length] === "-" && next.index === m.index + m[0].length + 1) {
      const k = resolveKey(`${m[0]}-${next[0]}`, exists);
      if (k) {
        keys.push(k);
        i++;
        continue;
      }
    }
    const k = resolveKey(m[0], exists);
    if (k) keys.push(k);
  }
  return keys;
}

/** Lower-cases the first letter when the first word is an ordinary word that only starts the sentence. */
export function lowerFirst(text, entries) {
  const m = /^([A-Z][a-z'’]*)\b/.exec(text);
  if (!m) return text;
  const first = m[1];
  if (first.length === 1 && first !== "A") return text;
  const e = entries.get(normalise(first));
  if (e && e.head !== first.toLowerCase()) return text;
  return text[0].toLowerCase() + text.slice(1);
}

/**
 * dict.tsv: one entry per line, sorted by key.
 *   word<TAB>definition
 *   word<TAB>=target
 */
export function serialize(entries) {
  const keys = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const lines = [];
  for (const k of keys) {
    const e = entries.get(k);
    const body = e.link !== undefined ? `=${e.link}` : e.text.replace(/[\t\n\r]/g, " ");
    lines.push(`${e.head}\t${body}`);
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
  const part = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
  const { rename } = await import("node:fs/promises");
  await rename(part, dest);
  return res.headers.get("last-modified");
}

/** Words the examples on the page need, whatever their rank. */
export const KEEP = ["I'm", "sorry", "got", "it", "you", "up", "no", "worries", "thanks", "okay", "fine"];

async function main() {
  const arg = process.argv[2];
  const dumpPath = resolve(arg ?? DEFAULT_DUMP);
  let lastModified = null;
  if (!existsSync(dumpPath)) {
    if (arg) throw new Error(`no such file: ${dumpPath}`);
    lastModified = await download(SOURCE_URL, dumpPath);
  }
  const collector = createCollector();
  const freq = new Map();
  let lines = 0;
  const t0 = Date.now();
  for await (const e of readJsonLines(dumpPath)) {
    lines++;
    if (e.lang_code !== undefined && e.lang_code !== "en") continue;
    countEntry(e, freq);
    collect(collector, e);
    if (lines % 250_000 === 0) console.log(`${lines} lines, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  console.log(`read ${lines} lines, ${collector.words.size} usable headwords`);
  const { entries, stats } = buildDictionary(finish(collector), freq, { keep: KEEP });
  const tsv = serialize(entries);

  const dataDir = join(ROOT, "data", "en");
  mkdirSync(dataDir, { recursive: true });
  await writeFile(join(dataDir, "dict.tsv"), tsv);
  const { gzipSync } = await import("node:zlib");
  const dumpDate = lastModified ? new Date(lastModified) : statSync(dumpPath).mtime;
  const manifest = {
    source: SOURCE_URL,
    sourceLicense: "CC BY-SA 4.0",
    dumpDate: dumpDate.toISOString().slice(0, 10),
    dumpFile: dumpPath.split(/[\\/]/).pop(),
    dumpSha256: await sha256(dumpPath),
    builtAt: new Date().toISOString().slice(0, 10),
    ranking: "word counts in the dump's own glosses and usage examples, inflections added to their base form",
    limits: { maxDefinitionWords: MAX_DEF_WORDS, seed: SEED_SIZE, maxDefinitions: MAX_DEFINITIONS },
    counts: {
      lines,
      ...stats,
      shipped: entries.size,
      dictBytes: Buffer.byteLength(tsv),
      dictGzipBytes: gzipSync(tsv, { level: 9 }).length,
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
