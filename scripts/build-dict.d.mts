// Types for build-dict.mjs, so the tests can import it under strict TypeScript.

export const SOURCE_URL: string;
export const MAX_WORD_LENGTH: number;
export const MAX_DEF_LENGTH: number;

export interface RawSense {
  glosses?: string[];
  tags?: string[];
  raw_tags?: string[];
  alt_of?: { word?: string }[];
  form_of?: { word?: string }[];
}

export type Classified =
  | { kind: "def"; text: string; tier: number }
  | { kind: "xref"; target: string | null; fallback: string | null; tier: number };

export function classifySense(sense: RawSense, word?: string): Classified | null;
export function parseCrossRef(
  gloss: string,
  sense?: RawSense,
): { target: string | null; fallback: string | null } | null;
export function cleanGloss(input: string): string;
export function pickSense(senses: RawSense[], word?: string): Classified | null;
export function isUsableHeadword(word: unknown): boolean;

export interface BuiltEntry {
  text?: string;
  alias?: string;
  src: string;
}

export function buildDictionary(
  entries: Iterable<unknown>,
  opts: { toSimplified: (s: string) => string; textToSimplified?: (s: string) => string },
): { entries: Map<string, BuiltEntry>; stats: Record<string, number> };

export function serialize(entries: Map<string, BuiltEntry>): string;
