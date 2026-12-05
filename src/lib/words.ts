// What counts as an English word, shared by the page and the worker.
//
// A word is a run of letters, marks and digits with apostrophes inside it, so
// "I'm", "don't" and "rock'n'roll" are one word each. Hyphens and everything
// else separate words.

const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;

/** A fresh global regex for one word. */
export function wordPattern(): RegExp {
  return new RegExp(WORD.source, "gu");
}

const COUNTER = wordPattern();

export function countWords(s: string): number {
  COUNTER.lastIndex = 0;
  let n = 0;
  while (COUNTER.exec(s) !== null) n++;
  return n;
}
