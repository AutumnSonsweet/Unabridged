// Chinese: bidirectional maximum matching, counted in characters.

import { type Dictionary, defOwner, entryInfo } from "./dict.ts";
import type { Lang } from "./lang.ts";
import { segment } from "./segment.ts";

/** Code points, ignoring whitespace and control characters. */
export function visibleLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xdc00 && c <= 0xdfff) continue; // second half of a surrogate pair
    if (c <= 0x20 || c === 0x3000 || c === 0xa0 || c === 1 || c === 2) continue;
    if (c === 0x2028 || c === 0x2029 || (c >= 0x2000 && c <= 0x200a) || c === 0x85 || c === 0xfeff) continue;
    n++;
  }
  return n;
}

export function chinese(dict: Dictionary): Lang {
  return {
    dict,
    segment: (text) => segment(text, dict),
    surface: (id) => dict.words[id] ?? "",
    owner: (id) => {
      const o = defOwner(dict, id);
      return dict.defs[o] ? o : -1;
    },
    measure: visibleLength,
    find: (word) => dict.index.get(word),
    node: (id) => id,
    info: (id) => entryInfo(dict, id),
  };
}
