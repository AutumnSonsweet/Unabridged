// Everything the worker does, without the messaging, so tests and scripts can use it.

import { formatOpen, normalize, parseOpen, type TeleNode, depthOf as teleDepth } from "../lib/tele.ts";
import type {
  CycleView,
  EntryView,
  LoopStep,
  Response,
  SentenceToken,
  ViewId,
  ViewPayload,
} from "../protocol.ts";
import { shortestCycle } from "./cycles.ts";
import type { Dictionary } from "./dict.ts";
import { Expander } from "./expand.ts";
import type { Lang } from "./lang.ts";
import type { Token } from "./segment.ts";
import { type Caps, checkTele, layers, tele, teleLength, type WholeText, wholeText } from "./views.ts";

type Result = Extract<Response, { type: "result" }>;

export interface ExpandRequest {
  text: string;
  depth: number;
  view: ViewId;
  /** Telescopic overrides, as in a link */
  open?: string;
}

export class Engine {
  readonly lang: Lang;
  readonly dict: Dictionary;
  readonly expander: Expander;
  private readonly cycleCache = new Map<number, number[] | null>();

  /** A bare dictionary means Chinese. */
  constructor(lang: Lang | Dictionary) {
    this.expander = new Expander(lang);
    this.lang = this.expander.lang;
    this.dict = this.lang.dict;
  }

  tokens(text: string): Token[] {
    return this.lang.segment(text);
  }

  lookup(word: string): EntryView | null {
    const id = this.lang.find(word);
    return id === undefined ? null : this.lang.info(id);
  }

  /** The dictionary word covering `offset` in `text`, as the segmenter sees it. */
  lookupAt(text: string, offset: number): EntryView | null {
    let pos = 0;
    for (const t of this.lang.segment(text)) {
      const s = typeof t === "string" ? t : this.lang.surface(t);
      if (offset >= pos && offset < pos + s.length) {
        if (typeof t !== "number") return null;
        const info = this.lang.info(t);
        return info ? { ...info, start: pos, end: pos + s.length } : null;
      }
      pos += s.length;
    }
    return null;
  }

  /**
   * Segments the definitions most inputs end up reaching, so the first real
   * request does not pay for it. Most of the dictionary is one big loop, so
   * twenty layers out from a few common words covers nearly all of it.
   */
  warmUp(text: string): void {
    this.expander.exactLength(this.tokens(text), 20);
  }

  cycle(id: number): number[] | null {
    const start = this.lang.node(id);
    if (!this.cycleCache.has(start)) {
      this.cycleCache.set(
        start,
        shortestCycle(this.expander, start, undefined, (t) => this.lang.node(t)),
      );
    }
    return this.cycleCache.get(start) ?? null;
  }

  /**
   * Each step of a loop with the definition it takes and the word in it that
   * leads on: 甜 is "有糖的味道", and 糖 is what leads on. Null if a step cannot
   * be found again, which would mean the loop and the dictionary disagree.
   */
  loopSteps(path: readonly number[]): LoopStep[] | null {
    const steps: LoopStep[] = [];
    for (let i = 0; i + 1 < path.length; i++) {
      const next = path[i + 1] as number;
      let definition = "";
      let mark: [number, number] | null = null;
      for (const t of this.expander.definitionTokens(path[i] as number)) {
        const s = typeof t === "string" ? t : this.lang.surface(t);
        if (
          mark === null &&
          typeof t === "number" &&
          this.expander.hasDefinition(t) &&
          this.lang.node(t) === next
        ) {
          mark = [definition.length, definition.length + s.length];
        }
        definition += s;
      }
      if (mark === null) return null;
      steps.push({ definition, mark });
    }
    return steps;
  }

  /** The telescopic state a request asks for, checked against the words. */
  private teleState(tokens: Token[], open: string, depth: number): TeleNode {
    const root = parseOpen(open, depth);
    checkTele(this.expander, tokens, root, 0);
    normalize(root);
    return root;
  }

  /**
   * The whole text a view stands for, up to `cap` units (see wholeText).
   * `limit`, when given, is checked against the exact length first, and
   * nothing is built if the text is longer.
   */
  text(
    req: ExpandRequest,
    cap: number,
    limit?: number,
  ): (WholeText & { tooLong: false }) | { tooLong: true; total: bigint } {
    const tokens = this.tokens(req.text);
    const view =
      req.view === "tele"
        ? { kind: "tele" as const, root: this.teleState(tokens, req.open ?? "", req.depth) }
        : { kind: "layers" as const, depth: req.depth };
    if (limit !== undefined) {
      const total =
        view.kind === "tele"
          ? teleLength(this.expander, tokens, view.root)
          : this.expander.exactLength(tokens, view.depth);
      if (total > BigInt(limit)) return { tooLong: true, total };
    }
    return { ...wholeText(this.expander, tokens, view, cap), tooLong: false };
  }

  /** `caps` may be a single number: the wall cap, with the others scaled from it. */
  expand(id: number, req: ExpandRequest, caps: Caps | number): Result {
    const cap: Caps =
      typeof caps === "number"
        ? { wall: caps, layer: Math.ceil(caps / 40), tele: Math.ceil(caps / 8) }
        : caps;
    const { text, depth, view } = req;
    const tokens = this.tokens(text);
    const sentence: SentenceToken[] = tokens.map((t) =>
      typeof t === "string"
        ? { text: t, word: false }
        : { text: this.lang.surface(t), word: this.expander.hasDefinition(t) },
    );
    const plain = !sentence.some((t) => t.word);

    const t0 = performance.now();
    let total: bigint;
    let payload: ViewPayload;
    let t1: number;
    switch (view) {
      case "layers": {
        const r = layers(this.expander, tokens, depth, cap);
        t1 = performance.now();
        total = r.total;
        payload = { view, layers: r.layers, shares: r.shares.map(String) };
        break;
      }
      default: {
        const root = this.teleState(tokens, req.open ?? "", depth);
        const r = tele(this.expander, tokens, root, cap.tele);
        t1 = performance.now();
        total = r.total;
        payload = {
          view: "tele",
          items: r.items,
          shown: r.shown,
          truncated: r.truncated,
          d: root.rest,
          open: formatOpen(root),
          depth: teleDepth(root),
        };
        break;
      }
    }
    const t2 = performance.now();

    const cycles: CycleView[] = [];
    const seen = new Set<number>();
    for (const t of tokens) {
      if (typeof t !== "number" || !this.expander.hasDefinition(t)) continue;
      const node = this.lang.node(t);
      if (seen.has(node)) continue;
      seen.add(node);
      const path = this.cycle(t);
      const steps = path ? this.loopSteps(path) : null;
      cycles.push({
        word: this.lang.surface(t),
        path: path ? path.map((p) => this.lang.surface(p)) : null,
        ...(steps ? { steps } : {}),
      });
    }

    return {
      type: "result",
      id,
      text,
      depth,
      view: payload.view,
      total: total.toString(),
      inputLength: this.lang.measure(text),
      payload,
      sentence,
      cycles,
      plain,
      timing: { lengthMs: t1 - t0, renderMs: t2 - t1 },
    };
  }
}
