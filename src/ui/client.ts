// Talks to the dictionary worker. Every request carries an id; answers to
// anything but the newest request of each kind are dropped.

import type { EntryView, Request, Response, TextRequest, TextResult, ViewId } from "../protocol.ts";

type Result = Extract<Response, { type: "result" }>;

export interface ClientEvents {
  ready(info: { words: number; loadMs: number; parseMs: number }): void;
  failed(message: string): void;
  result(result: Result): void;
}

export class DictClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private latestExpand = 0;
  private latestLookup = 0;
  private lookupResolve: ((entry: EntryView | null) => void) | null = null;
  private readonly texts = new Map<number, (r: TextResult | null) => void>();
  private readonly events: ClientEvents;
  private readonly createWorker: () => Worker;
  isReady = false;

  /** createWorker picks the language: each page has its own worker and dictionary. */
  constructor(createWorker: () => Worker, events: ClientEvents) {
    this.createWorker = createWorker;
    this.events = events;
  }

  start(): void {
    if (this.worker) return;
    try {
      this.worker = this.createWorker();
    } catch (err) {
      this.events.failed(err instanceof Error ? err.message : String(err));
      return;
    }
    this.worker.addEventListener("message", (event: MessageEvent<Response>) => this.onMessage(event.data));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      if (!this.isReady) this.events.failed(event.message || "worker error");
    });
  }

  get started(): boolean {
    return this.worker !== null;
  }

  private send(req: Request): void {
    this.worker?.postMessage(req);
  }

  expand(text: string, depth: number, view: ViewId = "tele", open = ""): number {
    const id = this.nextId++;
    this.latestExpand = id;
    this.send({ type: "expand", id, text, depth, view, open });
    return id;
  }

  /** The whole text of a view, built in the worker; null if the worker failed on it. */
  text(req: Omit<TextRequest, "type" | "id">): Promise<TextResult | null> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.texts.set(id, resolve);
      this.send({ ...req, type: "text", id });
    });
  }

  /** Resolves with null when a newer lookup replaced this one. */
  lookup(word: string): Promise<EntryView | null> {
    return this.ask({ type: "lookup", id: 0, word });
  }

  lookupAt(text: string, offset: number): Promise<EntryView | null> {
    return this.ask({ type: "lookupAt", id: 0, text, offset });
  }

  private ask(req: Request): Promise<EntryView | null> {
    const id = this.nextId++;
    this.latestLookup = id;
    this.lookupResolve?.(null);
    return new Promise((resolve) => {
      this.lookupResolve = resolve;
      this.send({ ...req, id });
    });
  }

  private onMessage(msg: Response): void {
    switch (msg.type) {
      case "ready":
        this.isReady = true;
        this.events.ready(msg);
        break;
      case "failed":
        if (msg.id === undefined) this.events.failed(msg.message);
        else if (this.texts.has(msg.id)) {
          this.texts.get(msg.id)?.(null);
          this.texts.delete(msg.id);
        } else if (msg.id === this.latestLookup) this.lookupResolve?.(null);
        break;
      case "text":
        this.texts.get(msg.id)?.(msg);
        this.texts.delete(msg.id);
        break;
      case "result":
        if (msg.id === this.latestExpand) this.events.result(msg);
        break;
      case "entry":
        if (msg.id === this.latestLookup) {
          this.lookupResolve?.(msg.entry);
          this.lookupResolve = null;
        }
        break;
    }
  }
}
