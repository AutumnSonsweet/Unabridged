// The language switch and the one-line hint pointing non-Chinese readers at the English page.

/** Parameters that travel with the language switch. */
const CARRIED = ["view"];
export const HINT_KEY = "unabridged.hint";

export function initChrome(): void {
  for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-lang-switch]")) {
    a.addEventListener("click", () => {
      const here = new URLSearchParams(location.search);
      const url = new URL(a.href);
      for (const key of CARRIED) {
        const v = here.get(key);
        if (v !== null) url.searchParams.set(key, v);
        else url.searchParams.delete(key);
      }
      a.href = url.toString();
    });
  }

  const hint = document.getElementById("lang-hint");
  const close = document.getElementById("lang-hint-close");
  if (hint && close) {
    close.addEventListener("click", () => {
      try {
        localStorage.setItem(HINT_KEY, "off");
      } catch {
        // private mode: it just comes back next time
      }
      delete document.documentElement.dataset.hint;
      document.getElementById("q")?.focus({ preventScroll: true });
    });
  }
}
