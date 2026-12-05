// Rewritten layer by layer. Layer 0 is the sentence; each layer below it is
// the whole of the one above with every word replaced by its definition. The
// newest layer is at the bottom in full (up to the cap); the ones above it
// fold to two lines so it stays readable. Each part is tinted by the word of
// the sentence it grew from, and the sentence bar says how much each word
// turned into.

import type { Layer, Result } from "../../protocol.ts";
import { reducedMotion } from "../dom.ts";
import { wallFontSize } from "../wall.ts";
import {
  type Para,
  percent,
  type Rendered,
  type Run,
  samePrev,
  scrollUnderBar,
  type View,
  type ViewHost,
} from "./view.ts";

/** Characters (UTF-16 units) per part of the newest layer; parts off screen are skipped by layout. */
const PART = 2000;

function payload(r: Result) {
  if (r.payload.view !== "layers") throw new Error("not a layers result");
  return r.payload;
}

interface Segment {
  text: string;
  /** The sentence word it grew from; null for punctuation and words without a definition */
  from: string | null;
  /** Alternate tint, so neighbouring parts can be told apart */
  alt: boolean;
}

/** Splits a layer's text into the parts each sentence token grew into. */
export function segments(layer: Layer, r: Result): Segment[] {
  const out: Segment[] = [];
  let words = 0;
  r.sentence.forEach((tok, i) => {
    const start = layer.starts[i] ?? -1;
    if (start < 0) return;
    let end = layer.text.length;
    for (let j = i + 1; j < layer.starts.length; j++) {
      const s = layer.starts[j] ?? -1;
      if (s >= 0) {
        end = s;
        break;
      }
    }
    const text = layer.text.slice(start, end);
    if (tok.word) words++;
    if (text !== "") out.push({ text, from: tok.word ? tok.text : null, alt: words % 2 === 0 });
  });
  return out;
}

function span(seg: Segment, text: string, first: boolean): HTMLElement | Text {
  if (seg.from === null) return document.createTextNode(text);
  const s = document.createElement("span");
  s.className = `from ${seg.alt ? "b" : "a"}${first ? " start" : ""}`;
  s.dataset.from = seg.from;
  s.textContent = text;
  return s;
}

export class LayersView implements View {
  readonly id = "layers" as const;
  private readonly host: ViewHost;

  constructor(host: ViewHost) {
    this.host = host;
  }

  render(r: Result, previous: Result | null): Rendered {
    const p = payload(r);
    const { root, locale } = this.host;
    const { t } = locale;
    const prev = samePrev(r, previous);
    const newest = p.layers[p.layers.length - 1] as Layer;
    const size = wallFontSize(newest.shown * locale.wallScale);
    root.style.setProperty("--wall-size", `${size}px`);
    // Roughly how much text two lines of an older layer hold.
    const oldSize = Math.min(size, 16);
    const twoLines = (2 * Math.max(1, this.host.width() - 72)) / (oldSize * locale.glyphEm);

    const list = document.createElement("div");
    list.className = "layers";
    let nodes = 1;
    for (const layer of p.layers) {
      const isNew = layer === newest;
      const sec = document.createElement("section");
      sec.className = isNew ? "layer newest" : "layer old";
      if (isNew && (!prev || r.depth > prev.depth) && !reducedMotion()) sec.classList.add("fresh");
      sec.dataset.k = String(layer.depth);
      sec.id = `layer-${layer.depth}`;
      const head = document.createElement("p");
      head.className = "layer-head";
      const k = document.createElement("span");
      k.className = "layer-k";
      k.textContent = t.layer(layer.depth);
      const n = document.createElement("span");
      n.className = "layer-n";
      n.textContent = t.units(BigInt(layer.total));
      head.append(k, n);
      sec.append(head);
      nodes += 6;

      const segs = segments(layer, r);
      if (isNew) {
        const body = document.createElement("div");
        body.className = "layer-text";
        let part = document.createElement("div");
        part.className = "part";
        body.append(part);
        let room = PART;
        for (const seg of segs) {
          let rest = seg.text;
          let first = true;
          while (rest !== "") {
            if (room <= 0) {
              part = document.createElement("div");
              part.className = "part";
              body.append(part);
              room = PART;
              nodes++;
            }
            const piece = rest.slice(0, room);
            rest = rest.slice(piece.length);
            room -= piece.length;
            part.append(span(seg, piece, first));
            first = false;
            nodes += 2;
          }
        }
        // Placeholder heights for parts the browser has not laid out yet.
        const perLine = Math.max(1, Math.floor((this.host.width() - 40) / (size * locale.glyphEm)));
        for (const el of body.children) {
          const chars = (el.textContent ?? "").length;
          (el as HTMLElement).style.setProperty(
            "contain-intrinsic-block-size",
            `auto ${Math.ceil(chars / perLine) * size * 1.9}px`,
          );
        }
        sec.append(body);
      } else {
        const body = document.createElement("p");
        body.className = "layer-text";
        body.id = `layer-text-${layer.depth}`;
        for (const seg of segs) body.append(span(seg, seg.text, true));
        nodes += 1 + segs.length * 2;
        sec.append(body);
        if (layer.shown * locale.wallScale > twoLines) {
          sec.classList.add("folded");
          const more = document.createElement("button");
          more.type = "button";
          more.className = "layer-toggle";
          more.textContent = t.showLayer;
          more.setAttribute("aria-expanded", "false");
          more.setAttribute("aria-controls", body.id);
          sec.append(more);
          nodes += 2;
          if (layer.truncated) {
            const tail = document.createElement("p");
            tail.className = "layer-tail";
            tail.textContent = t.tail(
              "layers",
              BigInt(layer.shown),
              BigInt(layer.total) - BigInt(layer.shown),
            );
            sec.append(tail);
            nodes += 2;
          }
        }
      }
      list.append(sec);
    }
    root.replaceChildren(list);
    const rest = BigInt(newest.total) - BigInt(newest.shown);
    return { tail: newest.truncated ? { shown: BigInt(newest.shown), rest } : null, nodes };
  }

  settle(r: Result, previous: Result | null): void {
    const prev = samePrev(r, previous);
    const { box, root } = this.host;
    if (!prev) {
      box.scrollTop = 0;
      // A deep link: the newest layer is what the numbers are about, so it comes into view,
      // with the layer before it above for context. Switched to from the other view, only
      // the box scrolls; the page stays where the reader left it.
      const switched = previous !== null && previous.text === r.text;
      const newest = root.querySelector<HTMLElement>(".layer.newest");
      const before = newest?.previousElementSibling as HTMLElement | null;
      if (
        newest &&
        newest.getBoundingClientRect().top - box.getBoundingClientRect().top > box.clientHeight * 0.6
      ) {
        scrollUnderBar(box, before ?? newest, false, !switched);
      }
      return;
    }
    if (prev.depth === r.depth) return;
    const newest = root.querySelector<HTMLElement>(".layer.newest");
    if (newest) scrollUnderBar(box, newest, !reducedMotion());
  }

  decorateSentence(bar: HTMLElement, r: Result): void {
    const p = payload(r);
    const total = BigInt(r.total);
    const { t } = this.host.locale;
    const words = bar.querySelectorAll<HTMLElement>("[data-i]");
    const shares = document.createElement("div");
    shares.className = "shares";
    shares.setAttribute("role", "img");
    const said: string[] = [];
    let n = 0;
    for (const el of words) {
      const i = Number(el.dataset.i);
      const tok = r.sentence[i];
      const part = BigInt(p.shares[i] ?? "0");
      if (!tok) continue;
      const seg = document.createElement("span");
      seg.className = tok.word ? `seg ${n % 2 === 0 ? "a" : "b"}` : "seg leaf";
      if (tok.word) n++;
      // Proportional, with a floor so that a tiny share still shows as a sliver.
      const share = total > 0n ? Number((part * 1_000_000n) / total) / 1_000_000 : 0;
      seg.style.flexGrow = String(Math.max(share, part > 0n ? 0.004 : 0));
      shares.append(seg);
      if (!tok.word) continue;
      const pct = percent(part, total);
      const fig = document.createElement("span");
      fig.className = "share-n";
      fig.textContent = pct;
      fig.setAttribute("aria-hidden", "true");
      fig.title = t.share(tok.text, part, pct);
      el.after(fig);
      said.push(t.share(tok.text, part, pct));
    }
    shares.setAttribute("aria-label", `${t.sharesLabel(r.depth)}: ${said.join("; ")}`);
    bar.append(shares);
  }

  click(e: MouseEvent): boolean {
    const toggle = (e.target as Element).closest<HTMLButtonElement>(".layer-toggle");
    if (!toggle) return false;
    const sec = toggle.closest(".layer");
    if (!sec) return true;
    const open = sec.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? this.host.locale.t.hideLayer : this.host.locale.t.showLayer;
    return true;
  }

  excerpt(r: Result): Para[] {
    const p = payload(r);
    const newest = p.layers[p.layers.length - 1];
    if (!newest) return [];
    const runs: Run[] = [];
    let budget = 3000;
    for (const seg of segments(newest, r)) {
      if (budget <= 0) break;
      const text = seg.text.slice(0, budget);
      budget -= text.length;
      if (seg.from !== null) runs.push({ text: seg.from, muted: true, sup: true });
      runs.push({ text, tint: seg.from === null ? 0 : seg.alt ? 3 : 1 });
    }
    return [{ runs }];
  }
}
