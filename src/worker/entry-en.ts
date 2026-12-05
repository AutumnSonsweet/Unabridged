// Worker for the English page.

import dictUrl from "../../data/en/dict.tsv?url";
import supplementUrl from "../../data/en/supplement.tsv?url";
import { TEXT_CAPS_EN } from "../text-caps.ts";
import { parseDictionary } from "./dict.ts";
import { Engine } from "./engine.ts";
import { English } from "./english.ts";
import { fetchDictionary, fetchText, markDownloaded, serve } from "./serve.ts";

serve({
  // Words, not characters: a word is about six characters, and the DOM budget is the same.
  caps: { wall: 12_000, layer: 240, tele: 1_500 },
  textCaps: TEXT_CAPS_EN,
  warmUp: "I'm sorry. Got it. You up? No worries. Fine.",
  async load() {
    const [dict, supplement] = await Promise.all([fetchDictionary(dictUrl), fetchText(supplementUrl)]);
    markDownloaded();
    return new Engine(new English(parseDictionary(dict, supplement)));
  },
});
