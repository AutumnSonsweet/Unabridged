// Everything that differs between the Chinese and the English page, apart from the HTML.

import type { ViewId } from "../protocol.ts";
import type { TextCaps } from "../text-caps.ts";

export interface ImageText {
  /** Labels for depth, count and growth. */
  labels: [string, string, string];
  footer: string;
  sans: string;
  serif: string;
  /** English breaks lines between words; Chinese can break almost anywhere. */
  wordWrap: boolean;
  /** Where a definition is cut short: "……" or "…" */
  ellipsis: string;
  /** The loop card: under the word, and the tag on the first stop */
  lineLede(word: string, stops: number): string;
  lineStart: string;
}

export interface Messages {
  /** The site name, as the header and the share image show it. */
  name: string;
  expand: string;
  binding: string;
  noDict: string;
  dictFailed: string;
  empty: string;
  waiting: string;
  plain: string;
  tooLong(n: number, max: number): string;
  more: string;
  less: string;
  atBottom(max: number): string;
  holding: string;
  /** "510 字" or "510 words" */
  count(n: bigint): string;
  ratio(total: bigint, input: number): string;
  time(n: bigint): string;
  /** "1.3 Moby-Dicks"; null where the page has no book to compare with. */
  book: ((n: bigint) => string) | null;
  /** The line under the numbers, saying exactly what was counted; empty in the telescopic view. */
  exact(view: ViewId, total: bigint, info: { depth: number }): string;
  /** How tall the text would stack, printed; it follows `exact` on the same line. */
  stack(total: bigint): string;
  /** The line after the text when it had to be cut. */
  tail(view: ViewId, shown: bigint, rest: bigint): string;
  /** Label over the big number, by view */
  countLabel: Record<ViewId, string>;
  /** "第 3 层" */
  layer(k: number): string;
  /** An exact count with its unit: "3,707 字", "1 word" */
  units(n: bigint): string;
  showLayer: string;
  hideLayer: string;
  /** Telescopic text: a word that opens, and the small word that folds a passage back */
  openWord(word: string): string;
  foldWord(word: string): string;
  /** One sentence word's part of the newest layer */
  share(word: string, n: bigint, pct: string): string;
  sharesLabel(depth: number): string;
  /** What the share image says the view is */
  caption(view: ViewId, depth: number): string;
  imageTitle: string;
  entryLabel: string;
  /** A word in the text that the dictionary does not have, so it stays as it is */
  notFound: string;
  showDefinition(word: string): string;
  steps(n: number): string;
  noLoop: string;
  /** The button after a loop that draws it as a share image, and its full name */
  loopImage: string;
  loopImageLabel(word: string): string;
  loopAlt(word: string, steps: number): string;
  linkCopied: string;
  linkFailed: string;
  textCopied: string;
  textFailed: string;
  /** The whole text is too long for the clipboard; the toast offers the download. */
  tooLongToCopy(total: bigint): string;
  /** The button in that toast */
  downloadText: string;
  /**
   * When the whole text is longer than a file holds: a warning, then how much
   * of the text the file keeps. Under the buttons, with the warning in bold,
   * and as the last line of the file itself.
   */
  fileCap(total: bigint, kept: bigint): readonly [warning: string, detail: string];
  /** Shown if putting a long file together takes a moment */
  preparing: string;
  /** Replaces "preparing" once the file is on its way */
  textSaved: string;
  downloadFailed: string;
  /** In WeChat, which saves no files */
  noFilesHere: string;
  imageFailed: string;
  imageAlt(text: string, depth: number): string;
  via(word: string): string;
  supplementBadge: string;
  supplementNote: string;
  supplementLink: string;
  wikiLabel(page: string): string;
  image: ImageText;
}

export interface Locale {
  readonly lang: "zh" | "en";
  /** Longest input, in the page's own units. */
  readonly maxInput: number;
  /** Characters a shared link may put in the box before the length check. */
  readonly maxLinkChars: number;
  countInput(text: string): number;
  /** Shown units times this is roughly the number of full-width characters, for the font size. */
  readonly wallScale: number;
  /** Average glyph width in em, for placeholder heights. */
  readonly glyphEm: number;
  wikiUrl(page: string): string;
  createWorker(): Worker;
  /** The same limits the page's worker keeps */
  readonly textCaps: TextCaps;
  readonly t: Messages;
}
