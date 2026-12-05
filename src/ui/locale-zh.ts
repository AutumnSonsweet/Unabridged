// The Chinese page.

import { readingTime } from "../lib/duration.ts";
import { cnUnit, formatCount, formatRatio, groupDigits } from "../lib/format.ts";
import { stackZh } from "../lib/stack.ts";
import { MAX_INPUT } from "../protocol.ts";
import { TEXT_CAPS_ZH } from "../text-caps.ts";
import { countChars } from "./dom.ts";
import type { Locale } from "./locale.ts";

/** 8689万字, 5000 字 */
const zi = (n: bigint) => cnUnit(formatCount(n), "字");

const SANS = `system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;

export const zh: Locale = {
  lang: "zh",
  maxInput: MAX_INPUT,
  maxLinkChars: MAX_INPUT,
  countInput: countChars,
  wallScale: 1,
  glyphEm: 1,
  wikiUrl: (page) => `https://zh.wiktionary.org/wiki/${encodeURIComponent(page)}`,
  createWorker: () => new Worker(new URL("../worker/entry-zh.ts", import.meta.url), { type: "module" }),
  textCaps: TEXT_CAPS_ZH,
  t: {
    name: "套娃词典",
    expand: "展开",
    binding: "词典装订中",
    noDict: "没装上",
    dictFailed: "词典没装订好，刷新页面再试一次。",
    empty: "先写点什么。",
    waiting: "词典还在装订，好了马上展开。",
    plain: "这句话太朴素了，词典里一个词都没查到。",
    tooLong: (n, max) => `再长宇宙就不够用了。最多 ${max} 个字，现在 ${n} 个。`,
    more: "再展开一层",
    less: "收回一层",
    atBottom: (max) => `到底了，${max} 层`,
    holding: "词典装订中，马上就好。",
    count: (n) => cnUnit(formatCount(n), "字"),
    ratio: (total, input) => cnUnit(formatRatio(total, input), "倍"),
    time: readingTime,
    book: null,
    exact: (view, n, { depth }) => {
      if (view === "tele") return "";
      const all = groupDigits(n);
      return n >= 10_000n
        ? `第 ${depth} 层精确到个位：${all} 字，原来的词一个不剩。`
        : `第 ${depth} 层一共 ${all} 字，原来的词一个不剩。`;
    },
    stack: stackZh,
    tail: (view, shown, rest) =>
      view === "tele"
        ? `只摆得下前 ${zi(shown)}，后面还有 ${zi(rest)}。`
        : `这一层只摆得下前 ${zi(shown)}，后面还有 ${zi(rest)}。`,
    countLabel: { layers: "这一层", tele: "眼前" },
    layer: (k) => `第 ${k} 层`,
    units: (n) => `${groupDigits(n)} 字`,
    showLayer: "展开这一层",
    hideLayer: "收起",
    openWord: (word) => `展开“${word}”`,
    foldWord: (word) => `把“${word}”换回来`,
    share: (word, n, pct) => `${word}：${groupDigits(n)} 字，占 ${pct}`,
    sharesLabel: (depth) => `第 ${depth} 层里，各个词占了多少`,
    caption: (view, depth) => (view === "layers" ? `第 ${depth} 层：每个词都换成了释义` : "逐词点开"),
    imageTitle: "分享图",
    entryLabel: "词条",
    notFound: "词典里没有这个词，所以它原样留着，不再往下换。",
    showDefinition: (word) => `${word}：查看释义`,
    steps: (n) => `，绕了 ${n} 步`,
    noLoop: "这个词暂时没绕回来。",
    loopImage: "生成图片",
    loopImageLabel: (word) => `生成“${word}”这一圈的图片`,
    loopAlt: (word, n) => `“${word}”查了 ${n} 次又查回自己的分享图`,
    linkCopied: "链接复制好了，打开就是同一面字墙。",
    linkFailed: "没复制成功，手动复制地址栏吧。",
    textCopied: "全文复制好了。",
    textFailed: "没复制成功，这个浏览器不太配合。可以下载成文件。",
    tooLongToCopy: (total) => `全文 ${zi(total)}，剪贴板装不下。`,
    downloadText: "下载 TXT",
    fileCap: (total, kept) => ["TXT 已截断", `（${formatCount(kept)}/${zi(total)}）`],
    preparing: "正在整理全文……",
    textSaved: "文件开始下载了。",
    downloadFailed: "文件没生成出来，再试一次吧。",
    noFilesHere: "微信里存不了文件，在浏览器里打开就能下载。",
    imageFailed: "这台设备画不了图，截个屏也一样。",
    imageAlt: (text, depth) => `“${text}”展开 ${depth} 层的分享图`,
    via: (word) => `借用“${word}”的释义。`,
    supplementBadge: "本项目补充",
    supplementNote: "维基词典没给出能用的释义，这条是我们写的。",
    supplementLink: "维基词典这一页",
    wikiLabel: (page) => `维基词典：${page}`,
    image: {
      labels: ["层数", "字数", "膨胀率"],
      footer: "释义来自维基词典贡献者，CC BY-SA 4.0",
      sans: SANS,
      serif: `"Songti SC", "STSong", "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", ${SANS}`,
      wordWrap: false,
      ellipsis: "……",
      lineLede: (word, n) => `本线为环线，共 ${n} 站，终点站还是“${word}”。`,
      lineStart: "起点也是终点",
    },
  },
};
