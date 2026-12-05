import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * Writes a gzip copy next to the hashed dictionary asset. GitHub Pages does not
 * reliably compress .tsv, so the worker fetches the .gz and inflates it itself.
 */
function gzipDictionary(): Plugin {
  let outDir = "dist";
  return {
    name: "unabridged:gzip-dictionary",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const assets = join(outDir, "assets");
      for (const file of readdirSync(assets)) {
        if (file.endsWith(".tsv")) {
          const path = join(assets, file);
          writeFileSync(`${path}.gz`, gzipSync(readFileSync(path), { level: 9 }));
        }
      }
    },
  };
}

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  base: "/Unabridged/",
  plugins: [gzipDictionary()],
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  build: {
    target: "es2020",
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: {
      // Two pages, one per language; each loads only its own dictionary.
      input: { main: resolve(root, "index.html"), en: resolve(root, "en/index.html") },
    },
  },
  worker: { format: "es" },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
  },
});
