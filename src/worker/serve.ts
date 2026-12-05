// The worker side of the protocol: loads one language's dictionary, answers
// requests, drops stale ones. Each language has its own entry file, so a page
// only ever downloads its own dictionary.

import { DEFAULT_VIEW, isView, MAX_DEPTH, type Request, type Response } from "../protocol.ts";
import type { TextCaps } from "../text-caps.ts";
import type { Engine } from "./engine.ts";
import type { Caps } from "./views.ts";

interface WorkerScope {
  postMessage(message: Response, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<Request>) => void): void;
}

export interface ServeOptions {
  /** Fetches and parses the dictionary. */
  load(): Promise<Engine>;
  /** Units (characters or words) each view keeps before it says how much is left. */
  caps: Caps;
  textCaps: TextCaps;
  /** Text expanded while idle, to warm the caches. */
  warmUp: string;
}

export async function fetchText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

/**
 * Fetches the gzip copy that the build writes next to a dictionary when the
 * browser can inflate it, the plain file otherwise. GitHub Pages does not
 * reliably compress .tsv.
 */
export async function fetchDictionary(url: string): Promise<string> {
  if (!import.meta.env.DEV && typeof DecompressionStream === "function") {
    try {
      const res = await fetch(`${url}.gz`);
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        // Some servers add Content-Encoding and the browser already inflated it.
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        return await new Response(stream).text();
      }
    } catch {
      // fall through to the plain file
    }
  }
  return fetchText(url);
}

export function serve(options: ServeOptions): void {
  const scope = self as unknown as WorkerScope;
  const post = (message: Response, transfer: Transferable[] = []): void =>
    scope.postMessage(message, transfer);

  let engine: Engine | null = null;
  let failed = false;
  const queue: Request[] = [];
  let scheduled = false;

  function handle(req: Request): void {
    if (!engine) return;
    switch (req.type) {
      case "expand": {
        const depth = Math.max(0, Math.min(MAX_DEPTH, Math.floor(req.depth)));
        const view = isView(req.view) ? req.view : DEFAULT_VIEW;
        post(engine.expand(req.id, { text: req.text, depth, view, open: req.open ?? "" }, options.caps));
        break;
      }
      case "text": {
        const depth = Math.max(0, Math.min(MAX_DEPTH, Math.floor(req.depth)));
        const view = isView(req.view) ? req.view : DEFAULT_VIEW;
        const ask = { text: req.text, depth, view, open: req.open ?? "" };
        const { copy, download } = options.textCaps;
        const r = req.purpose === "copy" ? engine.text(ask, copy, copy) : engine.text(ask, download);
        const base = { type: "text" as const, id: req.id, purpose: req.purpose, total: r.total.toString() };
        if (r.tooLong) {
          post({ ...base, included: 0, omitted: r.total.toString(), tooLong: true });
        } else if (req.purpose === "copy") {
          post({
            ...base,
            included: r.included,
            omitted: r.omitted.toString(),
            tooLong: false,
            content: r.text,
          });
        } else {
          const bytes = new TextEncoder().encode(r.text).buffer as ArrayBuffer;
          post({ ...base, included: r.included, omitted: r.omitted.toString(), tooLong: false, bytes }, [
            bytes,
          ]);
        }
        break;
      }
      case "lookup":
        post({ type: "entry", id: req.id, entry: engine.lookup(req.word) });
        break;
      case "lookupAt":
        post({ type: "entry", id: req.id, entry: engine.lookupAt(req.text, req.offset) });
        break;
    }
  }

  /**
   * Runs queued requests on the next task, so that a burst of clicks collapses
   * into the newest expand request instead of computing every step in between.
   */
  function drain(): void {
    scheduled = false;
    if (!engine) return;
    const pending = queue.splice(0);
    let lastExpand = -1;
    for (let i = 0; i < pending.length; i++) if (pending[i]?.type === "expand") lastExpand = i;
    for (let i = 0; i < pending.length; i++) {
      const req = pending[i] as Request;
      if (req.type === "expand" && i !== lastExpand) continue;
      try {
        handle(req);
      } catch (err) {
        post({ type: "failed", id: req.id, message: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  function schedule(): void {
    if (!scheduled) {
      scheduled = true;
      setTimeout(drain, 0);
    }
  }

  scope.addEventListener("message", (event) => {
    if (failed) return;
    queue.push(event.data);
    if (engine) schedule();
  });

  /** Warms the caches while nobody is waiting; a request that arrives meanwhile queues behind it. */
  function warmUp(): void {
    try {
      engine?.warmUp(options.warmUp);
    } catch {
      // only an optimisation
    }
    if (queue.length > 0) schedule();
  }

  async function load(): Promise<void> {
    const t0 = performance.now();
    try {
      const { engine: e, fetchedAt } = await timed(options.load);
      engine = e;
      const t2 = performance.now();
      post({ type: "ready", words: e.dict.words.length, loadMs: fetchedAt - t0, parseMs: t2 - fetchedAt });
      if (queue.length > 0) schedule();
      else setTimeout(warmUp, 0);
    } catch (err) {
      failed = true;
      post({ type: "failed", message: err instanceof Error ? err.message : String(err) });
    }
  }

  void load();
}

/** Marks when the download finished, so load and parse times can be told apart. */
let downloadedAt = 0;
export function markDownloaded(): void {
  downloadedAt = performance.now();
}

async function timed(load: () => Promise<Engine>): Promise<{ engine: Engine; fetchedAt: number }> {
  downloadedAt = 0;
  const engine = await load();
  return { engine, fetchedAt: downloadedAt || performance.now() };
}
