// Parses data/dict.tsv and data/supplement.tsv into flat arrays plus a lookup index.
//
// dict.tsv        word<TAB>definition[<TAB>source page]
//                 word<TAB>=target[<TAB>source page]       (cross-reference)
// supplement.tsv  word<TAB>definition                       (our own wording, overrides dict.tsv)
// Lines starting with # and blank lines are ignored in both.

export interface Dictionary {
  /** id → headword */
  readonly words: string[];
  /** id → definition text; "" for aliases and words without a definition */
  readonly defs: string[];
  /** id → id whose definition this word borrows, or -1 */
  readonly alias: Int32Array;
  /** id → Wiktionary page title when it differs from the headword */
  readonly src: (string | undefined)[];
  /** id → 1 when the definition is ours (supplement.tsv) */
  readonly supplement: Uint8Array;
  readonly index: Map<string, number>;
  /** first UTF-16 unit → longest headword (in units) starting with it */
  readonly maxFwd: Map<number, number>;
  /** last UTF-16 unit → longest headword (in units) ending with it */
  readonly maxBwd: Map<number, number>;
}

interface RawEntry {
  word: string;
  def: string;
  aliasTo: string | null;
  src: string | undefined;
  supplement: boolean;
}

function parseLines(tsv: string, supplement: boolean, into: Map<string, RawEntry>): void {
  let start = 0;
  const n = tsv.length;
  while (start < n) {
    let end = tsv.indexOf("\n", start);
    if (end < 0) end = n;
    let line = tsv.slice(start, end);
    start = end + 1;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line === "" || line.charCodeAt(0) === 35 /* # */) continue;
    const t1 = line.indexOf("\t");
    if (t1 <= 0) continue;
    const word = line.slice(0, t1);
    const t2 = line.indexOf("\t", t1 + 1);
    const body = (t2 < 0 ? line.slice(t1 + 1) : line.slice(t1 + 1, t2)).trim();
    const src = t2 < 0 ? undefined : line.slice(t2 + 1).trim() || undefined;
    if (body === "") continue;
    const isAlias = !supplement && body.charCodeAt(0) === 61; /* = */
    const prev = into.get(word);
    into.set(word, {
      word,
      def: isAlias ? "" : body,
      aliasTo: isAlias ? body.slice(1) : null,
      // A supplement keeps the Wiktionary page link of the entry it replaces.
      src: src ?? prev?.src ?? (supplement && prev ? prev.word : undefined),
      supplement,
    });
  }
}

export function parseDictionary(dictTsv: string, supplementTsv = ""): Dictionary {
  const raw = new Map<string, RawEntry>();
  parseLines(dictTsv, false, raw);
  parseLines(supplementTsv, true, raw);

  const count = raw.size;
  const words: string[] = new Array(count);
  const defs: string[] = new Array(count);
  const src: (string | undefined)[] = new Array(count);
  const alias = new Int32Array(count).fill(-1);
  const supplement = new Uint8Array(count);
  const index = new Map<string, number>();
  const maxFwd = new Map<number, number>();
  const maxBwd = new Map<number, number>();

  let id = 0;
  for (const e of raw.values()) {
    words[id] = e.word;
    defs[id] = e.def;
    src[id] = e.src;
    supplement[id] = e.supplement ? 1 : 0;
    index.set(e.word, id);
    const len = e.word.length;
    const first = e.word.charCodeAt(0);
    const last = e.word.charCodeAt(len - 1);
    if ((maxFwd.get(first) ?? 0) < len) maxFwd.set(first, len);
    if ((maxBwd.get(last) ?? 0) < len) maxBwd.set(last, len);
    id++;
  }
  // Second pass: resolve alias targets now that every word has an id.
  id = 0;
  for (const e of raw.values()) {
    if (e.aliasTo !== null) {
      const target = index.get(e.aliasTo);
      if (target !== undefined && target !== id && defs[target] !== "") alias[id] = target;
    }
    id++;
  }
  return { words, defs, alias, src, supplement, index, maxFwd, maxBwd };
}

/** Id of the entry whose definition text a word uses (itself unless it is an alias). */
export function defOwner(dict: Dictionary, id: number): number {
  const a = dict.alias[id] ?? -1;
  return a >= 0 ? a : id;
}

export function hasDefinition(dict: Dictionary, id: number): boolean {
  return dict.defs[defOwner(dict, id)] !== "";
}

export interface EntryInfo {
  word: string;
  definition: string;
  /** Set when the definition is borrowed: 错 → 錯 style references. */
  via: string | null;
  page: string;
  supplement: boolean;
}

export function entryInfo(dict: Dictionary, id: number): EntryInfo | null {
  const word = dict.words[id];
  if (word === undefined) return null;
  const owner = defOwner(dict, id);
  const definition = dict.defs[owner] ?? "";
  if (definition === "") return null;
  return {
    word,
    definition,
    via: owner === id ? null : (dict.words[owner] ?? null),
    page: dict.src[owner] ?? dict.words[owner] ?? word,
    supplement: dict.supplement[owner] === 1,
  };
}
