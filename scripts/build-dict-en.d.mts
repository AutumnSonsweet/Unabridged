// Types for build-dict-en.mjs, so the tests can import it under strict TypeScript.

export const SOURCE_URL: string;
export const MAX_DEF_WORDS: number;
export const SEED_SIZE: number;
export const MAX_DEFINITIONS: number;
export const KEEP: string[];

export interface RawSense {
  glosses?: string[];
  tags?: string[];
  raw_tags?: string[];
  qualifier?: string;
  alt_of?: { word?: string }[];
  form_of?: { word?: string }[];
  examples?: { text?: string }[];
}

export interface RawEntry {
  word?: string;
  pos?: string;
  lang_code?: string;
  senses?: RawSense[];
}

export type Classified =
  | { kind: "def"; text: string; tier: number }
  | { kind: "link"; target: string; text: string; tier: number; inflection: boolean };

export interface Candidate {
  kind: "def" | "link";
  text: string;
  tier: number;
  target?: string;
  pos: string;
  posRank: number;
  order: number;
  shadowed?: boolean;
}

export interface WordState {
  cands: Candidate[];
  best: Candidate | null;
  bestDef: Candidate | null;
}

export interface Collector {
  words: Map<string, WordState>;
}

export interface ShippedEntry {
  head: string;
  text?: string;
  link?: string;
}

export interface BuildStats {
  headwords: number;
  keys: number;
  linksResolved: number;
  linksFellBack: number;
  dropped: number;
  seeded: number;
  reachedByDefinitions: number;
  regularFormsLeftOut: number;
  definitions: number;
  links: number;
}

export function isUsableHeadword(word: unknown): boolean;
export function posRank(pos: string, word: string, gloss?: string): number;
export function glossText(glosses: string[]): string;
export function trimDefinition(s: string, max?: number): string;
export function cleanGloss(input: string, max?: number): string;
export function linkTarget(sense: RawSense): string | null;
export function classifySense(sense: RawSense): Classified | null;
export function createCollector(): Collector;
export function collect(collector: Collector, entry: RawEntry): void;
export function finish(collector: Collector): Map<string, WordState>;
export function countText(text: unknown, freq: Map<string, number>): void;
export function countEntry(entry: RawEntry, freq: Map<string, number>): void;
export function buildDictionary(
  words: Map<string, WordState>,
  freq: Map<string, number>,
  opts?: { seed?: number; maxDefinitions?: number; keep?: string[] },
): { entries: Map<string, ShippedEntry>; stats: BuildStats; score: Map<string, number> };
export function definitionKeys(text: string, exists: (key: string) => boolean): string[];
export function lowerFirst(text: string, entries: Map<string, { head: string }>): string;
export function serialize(entries: Map<string, ShippedEntry>): string;
