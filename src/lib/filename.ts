// File names for a downloaded text: 套娃词典-我错了-第3层.txt, unabridged-im-sorry-layer-3.txt.

/** Longest piece of the sentence a name keeps: code points in Chinese, characters in English. */
export const NAME_CHARS = { zh: 12, en: 40 } as const;

/**
 * The sentence as it can stand in a file name on any system: letters and
 * digits only, everything between them one hyphen, apostrophes dropped
 * (I'm → im), English in lower case, cut to a sensible length.
 */
export function fileSlug(lang: "zh" | "en", sentence: string): string {
  const base = lang === "en" ? sentence.toLowerCase() : sentence;
  const words = base
    .normalize("NFC")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const cut = Array.from(words).slice(0, NAME_CHARS[lang]).join("").replace(/-+$/, "");
  return cut === "" ? (lang === "en" ? "text" : "全文") : cut;
}

/** The loop image: 套娃词典-甜-绕圈.png, unabridged-sorry-loop.png. */
export function loopFileName(lang: "zh" | "en", word: string): string {
  const slug = fileSlug(lang, word);
  return lang === "en" ? `unabridged-${slug}-loop.png` : `套娃词典-${slug}-绕圈.png`;
}

export function textFileName(lang: "zh" | "en", sentence: string, depth: number): string {
  const slug = fileSlug(lang, sentence);
  return lang === "en" ? `unabridged-${slug}-layer-${depth}.txt` : `套娃词典-${slug}-第${depth}层.txt`;
}
