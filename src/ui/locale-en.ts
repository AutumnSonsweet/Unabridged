// The English page.

import { formatCountEn, formatRatioEn, mobyDicks, readingTimeEn, wordsEn } from "../lib/en.ts";
import { groupDigits } from "../lib/format.ts";
import { stackEn } from "../lib/stack.ts";
import { countWords } from "../lib/words.ts";
import { TEXT_CAPS_EN } from "../text-caps.ts";
import type { Locale } from "./locale.ts";

const SANS = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;

export const en: Locale = {
  lang: "en",
  maxInput: 15,
  maxLinkChars: 160,
  countInput: countWords,
  wallScale: 3,
  glyphEm: 0.5,
  wikiUrl: (page) => `https://en.wiktionary.org/wiki/${encodeURIComponent(page)}#English`,
  createWorker: () => new Worker(new URL("../worker/entry-en.ts", import.meta.url), { type: "module" }),
  textCaps: TEXT_CAPS_EN,
  t: {
    name: "Unabridged",
    expand: "Expand",
    binding: "Loading",
    noDict: "No dictionary",
    dictFailed: "The dictionary didn't load. Refresh the page and try again.",
    empty: "Type something first.",
    waiting: "Still loading the dictionary. It'll expand the moment it arrives.",
    plain: "None of those words are in the dictionary. That's almost impressive.",
    tooLong: (n, max) => `Any longer and we'd run out of universe. ${max} words at most; that's ${n}.`,
    more: "One layer deeper",
    less: "One layer back",
    atBottom: (max) => `That's all ${max} layers`,
    holding: "Loading the dictionary. Won't be long.",
    count: wordsEn,
    ratio: formatRatioEn,
    time: readingTimeEn,
    book: mobyDicks,
    stack: stackEn,
    exact: (view, n, { depth }) => {
      if (view === "tele") return "";
      const all = groupDigits(n);
      const words = n === 1n ? "word" : "words";
      return n >= 10_000n
        ? `Layer ${depth}: exactly ${all} words. Not one of the original words is left.`
        : `Layer ${depth}: ${all} ${words}. Not one of the original words is left.`;
    },
    tail: (view, shown, rest) =>
      view === "tele"
        ? `That's the first ${formatCountEn(shown)} words. The other ${formatCountEn(rest)} don't fit.`
        : `That's the first ${formatCountEn(shown)} words of this layer. There are ${formatCountEn(rest)} more where they came from.`,
    countLabel: { layers: "This layer", tele: "On screen" },
    layer: (k) => `Layer ${k}`,
    units: (n) => `${groupDigits(n)} ${n === 1n ? "word" : "words"}`,
    showLayer: "Show all of it",
    hideLayer: "Fold it",
    openWord: (word) => `Open “${word}”`,
    foldWord: (word) => `Put “${word}” back`,
    share: (word, n, pct) => `${word}: ${groupDigits(n)} ${n === 1n ? "word" : "words"}, ${pct}`,
    sharesLabel: (depth) => `How much of layer ${depth} each word turned into`,
    caption: (view, depth) =>
      view === "layers"
        ? `Layer ${depth}: every word replaced by its definition`
        : "Opened by hand, word by word",
    imageTitle: "Share image",
    entryLabel: "Dictionary entry",
    notFound: "Not in the dictionary, so it stays as it is and goes no further.",
    showDefinition: (word) => `${word}: show definition`,
    steps: (n) => `, ${n} ${n === 1 ? "step" : "steps"} around`,
    noLoop: "No way back to this one within eight steps.",
    loopImage: "Make an image",
    loopImageLabel: (word) => `Make an image of the loop from “${word}”`,
    loopAlt: (word, n) => `Looking up “${word}” leads back to it in ${n} ${n === 1 ? "step" : "steps"}`,
    linkCopied: "Link copied. It opens this exact wall.",
    linkFailed: "Couldn't copy. The address bar has it.",
    textCopied: "Copied, all of it.",
    textFailed: "Couldn't copy. This browser isn't cooperating. You can download it instead.",
    tooLongToCopy: (total) => `That's ${formatCountEn(total)} words, more than a clipboard can hold.`,
    downloadText: "Download .txt",
    fileCap: (total, kept) => [".txt truncated", ` (${formatCountEn(kept)} / ${formatCountEn(total)} words)`],
    preparing: "Putting the text together…",
    textSaved: "Your file is on its way.",
    downloadFailed: "Couldn't make the file. Try again?",
    noFilesHere: "WeChat won't save files. Open this page in your browser to download it.",
    imageFailed: "This device can't draw the image. A screenshot works just as well.",
    imageAlt: (text, depth) => `“${text}” expanded ${depth} layers deep`,
    via: (word) => `Wiktionary sends this one to “${word}”.`,
    supplementBadge: "Ours",
    supplementNote: "Wiktionary had nothing usable here, so we wrote this one.",
    supplementLink: "the Wiktionary page",
    wikiLabel: (page) => `Wiktionary: ${page}`,
    image: {
      labels: ["Depth", "Words", "Growth"],
      footer: "Definitions by Wiktionary contributors, CC BY-SA 4.0",
      sans: SANS,
      serif: `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`,
      wordWrap: true,
      ellipsis: "…",
      lineLede: (word, n) =>
        `Circle line, ${n} ${n === 1 ? "stop" : "stops"}. The last stop is “${word}” again.`,
      lineStart: "First and last stop",
    },
  },
};
