// The mark: an open book with a smaller book on its right-hand page.
//
// Drawn on two grids: 64 units for the header, the share image and the
// large icons, 16 units for the browser tab, where every stroke lands on whole
// or half pixels to stay sharp. scripts/brand-assets.ts writes the favicon, the
// apple-touch-icon and the share cards from these shapes.

export interface Shape {
  /** SVG path data */
  d: string;
  /** Stroke width; a filled shape when absent. */
  w?: number;
}

/** 64 × 64 */
export const MARK_LARGE: Shape[] = [
  { d: "M32 16C25 11 15 10 6 12V51C15 49 25 49.5 32 54Z", w: 3.5 },
  { d: "M32 16C39 11 49 10 58 12V51C49 49 39 49.5 32 54Z", w: 3.5 },
  { d: "M45 25.5C42.6 24 39.4 23.7 37 24.3V38C39.4 37.4 42.6 37.7 45 39.2Z" },
  { d: "M45 25.5C47.4 24 50.6 23.7 53 24.3V38C50.6 37.4 47.4 37.7 45 39.2Z" },
];

/** 16 × 16 */
export const MARK_SMALL: Shape[] = [
  { d: "M8 3.9C6.2 2.7 3.6 2.5 1.25 3V13.2C3.6 12.7 6.2 12.9 8 14.1Z", w: 1.25 },
  { d: "M8 3.9C9.8 2.7 12.4 2.5 14.75 3V13.2C12.4 12.7 9.8 12.9 8 14.1Z", w: 1.25 },
  { d: "M11.4 6.6C10.8 6.2 10 6.1 9.5 6.3V10.2C10 10 10.8 10.1 11.4 10.5Z" },
  { d: "M11.4 6.6C12 6.2 12.8 6.1 13.3 6.3V10.2C12.8 10 12 10.1 11.4 10.5Z" },
];

/** Inner SVG markup, coloured through the classes s-accent (strokes) and f-accent (fills). */
export function markMarkup(shapes: Shape[]): string {
  return shapes
    .map((s) =>
      s.w === undefined
        ? `<path class="f-accent" d="${s.d}"/>`
        : `<path class="s-accent" d="${s.d}" fill="none" stroke-width="${s.w}" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join("");
}

export const MARK_COLORS = { light: "#b4432c", dark: "#f08a6e" };

/** A standalone SVG file that follows the system colour scheme: the favicon. */
export function markFile(size: "small" | "large" = "small", title = ""): string {
  const box = size === "small" ? 16 : 64;
  const rules = (c: string) => `.f-accent{fill:${c}}.s-accent{stroke:${c}}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}">` +
    (title ? `<title>${title}</title>` : "") +
    `<style>${rules(MARK_COLORS.light)}@media (prefers-color-scheme:dark){${rules(MARK_COLORS.dark)}}</style>` +
    `${markMarkup(size === "small" ? MARK_SMALL : MARK_LARGE)}</svg>`
  );
}
