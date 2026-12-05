// English: words, case-insensitive lookup with regular lemmatisation, counted in words.
//
// A word is a run of letters, marks and digits with apostrophes inside it, so
// "I'm", "don't" and "rock'n'roll" are one word each. Hyphens and everything
// else separate words, so "well-known" is two words whether or not the
// dictionary has it as one entry. The same rule counts the words, which is what
// keeps the exact count equal to the text.
//
// This module is also imported by scripts/build-dict-en.mjs, so the build
// prunes exactly the inflections this lemmatiser can find on its own.

import { countWords, wordPattern } from "../lib/words.ts";
import { type Dictionary, defOwner } from "./dict.ts";
import type { Lang } from "./lang.ts";
import type { Token } from "./segment.ts";

export { countWords, wordPattern };

/** Lookup key: lower case, curly apostrophes made straight. */
export function normalise(word: string): string {
  return word.toLowerCase().replace(/’/g, "'");
}

const VOWEL = /[aeiouy]/;

function undoubled(stem: string): string | null {
  const n = stem.length;
  if (n >= 3 && stem[n - 1] === stem[n - 2] && !"aeiouwxyls".includes(stem[n - 1] as string)) {
    return stem.slice(0, -1);
  }
  return null;
}

/**
 * Regular base forms to try for a word that is not in the dictionary as it
 * stands, best guess first. The word is already normalised.
 *
 *   cats → cat, boxes → box, worries → worry, knives → knife
 *   walked → walk, used → use, stopped → stop, worried → worry
 *   making → make, running → run, lying → lie
 *   taller → tall, nicer → nice, bigger → big, happiest → happy
 *   john's → john
 */
export function lemmaCandidates(word: string): string[] {
  const out: string[] = [];
  const add = (s: string | null): void => {
    if (s !== null && s.length >= 1 && s !== word && VOWEL.test(s) && !out.includes(s)) out.push(s);
  };
  const w = word;
  const n = w.length;

  if (n > 2 && w.endsWith("'s")) {
    const stem = w.slice(0, -2);
    add(stem);
    for (const c of lemmaCandidates(stem)) add(c);
    return out;
  }

  // Plurals and third person singular.
  if (n > 4 && w.endsWith("ies")) add(`${w.slice(0, -3)}y`);
  if (n > 4 && w.endsWith("ves")) {
    add(`${w.slice(0, -3)}f`);
    add(`${w.slice(0, -3)}fe`);
  }
  if (n > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) add(w.slice(0, -1));
  if (n > 3 && /(?:ses|xes|zes|ches|shes|oes)$/.test(w)) add(w.slice(0, -2));

  // Past tense and past participle.
  if (n > 4 && w.endsWith("ied")) add(`${w.slice(0, -3)}y`);
  if (n > 3 && w.endsWith("ed")) {
    add(w.slice(0, -1));
    const stem = w.slice(0, -2);
    add(stem);
    add(undoubled(stem));
  }

  // Present participle.
  if (n > 4 && w.endsWith("ying")) add(`${w.slice(0, -4)}ie`);
  if (n > 4 && w.endsWith("ing")) {
    const stem = w.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    add(undoubled(stem));
  }

  // Comparatives and superlatives.
  if (n > 4 && w.endsWith("ier")) add(`${w.slice(0, -3)}y`);
  if (n > 5 && w.endsWith("iest")) add(`${w.slice(0, -4)}y`);
  if (n > 3 && w.endsWith("er")) {
    const stem = w.slice(0, -2);
    add(stem);
    add(`${stem}e`);
    add(undoubled(stem));
  }
  if (n > 4 && w.endsWith("est")) {
    const stem = w.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    add(undoubled(stem));
  }
  return out;
}

/**
 * The lookup key a word resolves to, or null. `has` says whether a key is a
 * headword. Exact (case-folded) form first, then the regular base forms.
 */
export function resolveKey(word: string, has: (key: string) => boolean): string | null {
  const key = normalise(word);
  if (has(key)) return key;
  for (const c of lemmaCandidates(key)) if (has(c)) return c;
  return null;
}

/** Longest run of hyphen-joined words tried as a single entry, e.g. "mother-in-law". */
const MAX_HYPHEN_PARTS = 3;

export class English implements Lang {
  readonly dict: Dictionary;
  readonly measure = countWords;
  private readonly keys = new Map<string, number>();
  private readonly base: number;
  /** Surface ids from `base` on: spellings that differ from the headword. */
  private readonly extraText: string[] = [];
  private readonly extraEntry: number[] = [];
  /** surface → token id, or -1 when the word is not in the dictionary */
  private readonly memo = new Map<string, number>();

  constructor(dict: Dictionary) {
    this.dict = dict;
    this.base = dict.words.length;
    for (let id = 0; id < dict.words.length; id++) {
      const key = normalise(dict.words[id] as string);
      if (!this.keys.has(key)) this.keys.set(key, id);
    }
  }

  /** Dictionary id for a word, case-insensitively and through regular inflections, or -1. */
  entryFor(word: string): number {
    const key = resolveKey(word, (k) => this.keys.has(k));
    return key === null ? -1 : (this.keys.get(key) as number);
  }

  /** Token id for one word as written, or -1. */
  tokenFor(surface: string): number {
    const hit = this.memo.get(surface);
    if (hit !== undefined) return hit;
    const entry = this.entryFor(surface);
    let id = -1;
    if (entry >= 0) {
      if (this.dict.words[entry] === surface) id = entry;
      else {
        id = this.base + this.extraText.length;
        this.extraText.push(surface);
        this.extraEntry.push(entry);
      }
    }
    this.memo.set(surface, id);
    return id;
  }

  segment(text: string): Token[] {
    const out: Token[] = [];
    const leaf = (s: string): void => {
      if (s === "") return;
      const last = out.length - 1;
      const prev = out[last];
      if (typeof prev === "string") out[last] = prev + s;
      else out.push(s);
    };
    const words: { start: number; end: number }[] = [];
    for (const m of text.matchAll(wordPattern())) {
      words.push({ start: m.index, end: m.index + m[0].length });
    }
    let pos = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i] as { start: number; end: number };
      leaf(text.slice(pos, w.start));
      // Try hyphenated compounds first, longest first: "mother-in-law", "e-mail".
      let end = w.end;
      let id = -1;
      let used = i;
      for (let k = Math.min(words.length - 1, i + MAX_HYPHEN_PARTS - 1); k > i; k--) {
        let joined = true;
        for (let j = i; j < k; j++) {
          const a = words[j] as { end: number };
          const b = words[j + 1] as { start: number };
          if (b.start !== a.end + 1 || text[a.end] !== "-") joined = false;
        }
        if (!joined) continue;
        const e = (words[k] as { end: number }).end;
        const t = this.tokenFor(text.slice(w.start, e));
        if (t >= 0) {
          id = t;
          end = e;
          used = k;
          break;
        }
      }
      if (id < 0) id = this.tokenFor(text.slice(w.start, w.end));
      if (id >= 0) out.push(id);
      else leaf(text.slice(w.start, end));
      i = used;
      pos = end;
    }
    leaf(text.slice(pos));
    return out;
  }

  surface(id: number): string {
    return id < this.base ? (this.dict.words[id] ?? "") : (this.extraText[id - this.base] ?? "");
  }

  private entry(id: number): number {
    return id < this.base ? id : (this.extraEntry[id - this.base] ?? -1);
  }

  owner(id: number): number {
    const e = this.entry(id);
    if (e < 0) return -1;
    const o = defOwner(this.dict, e);
    return this.dict.defs[o] ? o : -1;
  }

  find(word: string): number | undefined {
    const id = this.tokenFor(word.trim());
    return id >= 0 ? id : undefined;
  }

  node(id: number): number {
    const o = this.owner(id);
    return o >= 0 ? o : id;
  }

  info(id: number): ReturnType<Lang["info"]> {
    const owner = this.owner(id);
    if (owner < 0) return null;
    const word = this.surface(id);
    const head = this.dict.words[owner] ?? word;
    return {
      word,
      definition: this.dict.defs[owner] ?? "",
      via: normalise(head) === normalise(word) ? null : head,
      page: this.dict.src[owner] ?? head,
      supplement: this.dict.supplement[owner] === 1,
    };
  }
}
