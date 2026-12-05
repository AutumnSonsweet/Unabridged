// Messages between the page and the dictionary worker.

export interface EntryView {
  word: string;
  definition: string;
  /** Word whose definition is borrowed (错 uses 錯's page), or null */
  via: string | null;
  /** Wiktionary page title */
  page: string;
  /** Written for this project, not taken from Wiktionary */
  supplement: boolean;
  /** For lookupAt: where the word sits in the text that was sent */
  start?: number;
  end?: number;
}

export interface CycleView {
  word: string;
  /** Words along the loop, first and last equal; null when nothing came back */
  path: string[] | null;
  /**
   * One per step of the loop: the definition of path[i], and where in it the
   * word that leads on to path[i + 1] stands, as [start, end) in UTF-16 units.
   */
  steps?: LoopStep[];
}

export interface LoopStep {
  definition: string;
  mark: [number, number];
}

export interface SentenceToken {
  text: string;
  /** True when the token is a dictionary word */
  word: boolean;
}

/**
 * How the expansion is shown.
 *   tele    words open in place where you click them (the default)
 *   layers  every word replaced by its definition, one layer under another
 */
export const VIEWS = ["tele", "layers"] as const;
export type ViewId = (typeof VIEWS)[number];
export const DEFAULT_VIEW: ViewId = "tele";

export function isView(v: unknown): v is ViewId {
  return typeof v === "string" && (VIEWS as readonly string[]).includes(v);
}

/** One rewrite of the whole text. */
export interface Layer {
  depth: number;
  /** Exact length, decimal */
  total: string;
  /** The start of the text, up to the cap for this layer */
  text: string;
  shown: number;
  truncated: boolean;
  /** Where the part that came from each sentence token starts in `text`; -1 once past the cap */
  starts: number[];
}

/** One piece of telescopic text. */
export type TeleItem =
  | string
  /** A word: surface, path, whether it can open */
  | { w: string; p: string; x: boolean }
  /** Start of an opened word's definition: the word it replaced, its path, supplement, level */
  | { o: string; p: string; s: boolean; l: number }
  /** End of one */
  | 0;

export type ViewPayload =
  | {
      view: "layers";
      layers: Layer[];
      /** Length of each sentence token's part at the deepest layer, decimal */
      shares: string[];
    }
  | {
      view: "tele";
      items: TeleItem[];
      shown: number;
      truncated: boolean;
      /** The state actually shown, checked against the words: rest of the root, and overrides */
      d: number;
      open: string;
      /** Deepest open level */
      depth: number;
    };

/**
 * The whole text a view stands for, built in the worker: in the telescopic
 * view everything the open words add up to, in the layers view the newest
 * layer. "copy" gives nothing when the text is over the copy limit; "download"
 * stops at the download cap and says how much it left out.
 */
export interface TextRequest {
  type: "text";
  id: number;
  purpose: "copy" | "download";
  text: string;
  depth: number;
  view: ViewId;
  open?: string;
}

export type Request =
  | { type: "expand"; id: number; text: string; depth: number; view: ViewId; open?: string }
  | TextRequest
  | { type: "lookup"; id: number; word: string }
  | { type: "lookupAt"; id: number; text: string; offset: number };

export type Response =
  | { type: "ready"; words: number; parseMs: number; loadMs: number }
  | { type: "failed"; message: string; id?: number }
  | {
      type: "result";
      id: number;
      text: string;
      /** Depth as requested (for tele, the depth every sentence word starts at) */
      depth: number;
      view: ViewId;
      /** Exact length of what the view shows, decimal */
      total: string;
      /** Visible characters (or words) of the original input */
      inputLength: number;
      payload: ViewPayload;
      sentence: SentenceToken[];
      cycles: CycleView[];
      /** No dictionary word was found in the input */
      plain: boolean;
      timing: { lengthMs: number; renderMs: number };
    }
  | { type: "entry"; id: number; entry: EntryView | null }
  | {
      type: "text";
      id: number;
      purpose: "copy" | "download";
      /** Exact length of the whole text, decimal */
      total: string;
      /** Units in `content` (or `bytes`) */
      included: number;
      /** Units left out: total − included, decimal */
      omitted: string;
      /** Over the copy limit: nothing was built */
      tooLong: boolean;
      /** For copy */
      content?: string;
      /** For download: the text as UTF-8, transferred */
      bytes?: ArrayBuffer;
    };

export type Result = Extract<Response, { type: "result" }>;
export type TextResult = Extract<Response, { type: "text" }>;

export const MAX_DEPTH = 99;
export const MAX_INPUT = 30;
