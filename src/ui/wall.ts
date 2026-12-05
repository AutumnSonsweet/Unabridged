// Sizing shared by the views.

/** Font size in px: generous for a few hundred characters, 12px from about 20 000 on. */
export function wallFontSize(chars: number): number {
  if (chars <= 80) return 22;
  const size = 22 - 4.2 * Math.log10(chars / 80);
  return Math.max(12, Math.min(22, Math.round(size * 2) / 2));
}
