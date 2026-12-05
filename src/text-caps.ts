// How much of the whole text a copy and a download take, in each page's own
// units. The worker stops there; the page says so before anyone presses a button.

export interface TextCaps {
  /** Past this, copying offers the file instead. */
  copy: number;
  /** A file stops here and ends by saying how much it left out. */
  download: number;
}

/**
 * A character is three bytes of UTF-8: six million of them make an 18 MB file,
 * which ordinary editors and phones still open. Copying stops near 1 MB.
 */
export const TEXT_CAPS_ZH: TextCaps = { copy: 300_000, download: 6_000_000 };

/**
 * A word with its space and punctuation is about six bytes: three million
 * words make an 18 MB file. Copying stops near 1 MB.
 */
export const TEXT_CAPS_EN: TextCaps = { copy: 150_000, download: 3_000_000 };
