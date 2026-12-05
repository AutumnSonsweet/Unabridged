// Worker for the Chinese page.

import dictUrl from "../../data/dict.tsv?url";
import supplementUrl from "../../data/supplement.tsv?url";
import { TEXT_CAPS_ZH } from "../text-caps.ts";
import { parseDictionary } from "./dict.ts";
import { Engine } from "./engine.ts";
import { fetchDictionary, fetchText, markDownloaded, serve } from "./serve.ts";

serve({
  // Telescopic text is nearly all buttons, the most expensive thing to lay out: a smaller page of it.
  caps: { wall: 50_000, layer: 1_200, tele: 4_000 },
  textCaps: TEXT_CAPS_ZH,
  warmUp: "我错了收到在吗",
  async load() {
    const [dict, supplement] = await Promise.all([fetchDictionary(dictUrl), fetchText(supplementUrl)]);
    markDownloaded();
    return new Engine(parseDictionary(dict, supplement));
  },
});
