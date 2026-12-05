// What the expander, the cycle finder and the engine need to know about a language.
//
// A word token is a number. In Chinese it is simply the dictionary id. In
// English it is a surface id: ids below dict.words.length are headwords as
// written, ids above stand for other spellings that lead to an entry
// ("Sorry", "worries", "went").

import type { Dictionary, EntryInfo } from "./dict.ts";
import type { Token } from "./segment.ts";

export interface Lang {
  readonly dict: Dictionary;
  /** Splits text into word tokens and leaves (punctuation, spaces, unknown words). */
  segment(text: string): Token[];
  /** How a word token reads in the text. */
  surface(id: number): string;
  /** Dictionary entry whose definition a word token uses, or -1 when it has none. */
  owner(id: number): number;
  /** Counted units in a piece of text: characters for Chinese, words for English. */
  measure(text: string): number;
  /** The word token for a single word typed or clicked on, if there is one. */
  find(word: string): number | undefined;
  /** Node for loop finding: tokens that share a definition are the same place. */
  node(id: number): number;
  /** What the word panel says about a word token. */
  info(id: number): EntryInfo | null;
}
