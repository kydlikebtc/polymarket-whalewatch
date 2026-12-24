import { buildTags, fitPost, usdCompact } from "./xComposer";

// 鲸鱼故事的文字（下一轮优化 R17）：网页标题、分享图上的字、给运营者复制去发的帖子，中英各一份。
// 纯函数，浏览器、分享图路由和引擎共用。分享图里的中文字全部出自这个文件，
// 字体子集（lib/storyFonts）按它裁，加了新字要重裁（scripts/story-font.py，lib/storyImage.test.ts 会拦）。

export type StoryLang = "zh" | "en";
export type StoryState = "won" | "lost" | "split" | "open" | "unknown";

/** 说一个故事要用到的数。 */
export interface StoryFacts {
  title: string;
  /** 买的是哪一边。 */
  outcome: string;
  usd: number;
  shares: number;
  vwap: number;
  fills: number;
  firstTs: number;
  lastTs: number;
}

export interface StoryOutcome {
  state: StoryState;
  /** 现价或结算价（0–1）；不知道是 null。 */
  price: number | null;
}

export const storyPnl = (f: StoryFacts, o: StoryOutcome): number | null =>
  o.price == null ? null : f.shares * o.price - f.usd;

/** $458,979：标题里用整数，不缩写。 */
export const usdExact = (n: number): string =>
  `$${Math.round(n).toLocaleString("en-US")}`;

/** 52¢ / 7.5¢。 */
export function storyCents(p: number): string {
  const c = Math.round(p * 1000) / 10;
  return `${Number.isInteger(c) ? c : c.toFixed(1)}¢`;
}

const enPnl = (n: number): string =>
  `${usdCompact(Math.abs(n))} ${n < 0 ? "down" : "up"}`;
const zhPnl = (n: number): string =>
  `${n < 0 ? "亏" : "赚"} ${usdCompact(Math.abs(n))}`;

/** 前后多久：54 分钟、3.5 小时；不到一分钟是 null。 */
export function storySpan(sec: number, lang: StoryLang): string | null {
  if (sec < 60) return null;
  const min = Math.round(sec / 60);
  if (min < 120) {
    if (lang === "zh") return `${min} 分钟`;
    return `${min} minute${min === 1 ? "" : "s"}`;
  }
  const h = Math.round(sec / 360) / 10;
  return lang === "zh" ? `${h} 小时` : `${h} hours`;
}

/** 一句话标题：「54 分钟，36 笔，$458,979」。 */
export function storyHeadline(f: StoryFacts, lang: StoryLang): string {
  const usd = usdExact(f.usd);
  const span = storySpan(f.lastTs - f.firstTs, lang);
  if (f.fills <= 1) return lang === "zh" ? `一笔 ${usd}` : `One buy: ${usd}`;
  if (lang === "zh")
    return span ? `${span}，${f.fills} 笔，${usd}` : `${f.fills} 笔，${usd}`;
  return span
    ? `${f.fills} buys in ${span}: ${usd}`
    : `${f.fills} buys: ${usd}`;
}

/** 「买的是 Miami (OH)，均价 52¢」。 */
export const storyBet = (f: StoryFacts, lang: StoryLang): string =>
  lang === "zh"
    ? `买的是 ${f.outcome}，均价 ${storyCents(f.vwap)}`
    : `Bought ${f.outcome} at an average of ${storyCents(f.vwap)}`;

/** 结果一句话。赚亏按一直拿到结算算，不含手续费。 */
export function storyResult(
  f: StoryFacts,
  o: StoryOutcome,
  lang: StoryLang,
): string {
  const pnl = storyPnl(f, o);
  const zh = lang === "zh";
  if (o.state === "unknown" || pnl == null || o.price == null)
    return zh ? "还没结算" : "Not settled yet";
  if (o.state === "open") {
    const now = storyCents(o.price);
    return zh
      ? `还没结算，现价 ${now}，账面${zhPnl(pnl)}`
      : `Not settled yet: now ${now}, ${enPnl(pnl)} on paper`;
  }
  const hold = zh
    ? `拿到结算约${zhPnl(pnl)}`
    : `about ${enPnl(pnl)} if held to settlement`;
  if (o.state === "won") return zh ? `押对了，${hold}` : `It won: ${hold}`;
  if (o.state === "lost") return zh ? `押错了，${hold}` : `It lost: ${hold}`;
  return zh ? `按平局结算，${hold}` : `It settled as a tie: ${hold}`;
}

/** 分享图上除了上面几句以外的字。 */
export const STORY_IMAGE_TEXT = {
  zh: {
    kicker: "鲸鱼故事",
    chart: "每一根是一笔买入，越高金额越大",
    price: "均价",
    payout: "押对的话能拿到",
    size: "买入",
    foot: "成交来自 Polymarket 公开数据，不是买卖建议",
  },
  en: {
    kicker: "Whale story",
    chart: "Each bar is one buy. Taller means bigger",
    price: "Average price",
    payout: "Pays if right",
    size: "Bought",
    foot: "Fills from Polymarket's public data. Not financial advice",
  },
} as const;

/** X 把任何链接都按 23 个字符算。 */
const X_URL_WEIGHT = 23;

/**
 * 可以直接发的帖子（≤280 加权字符）。@Polymarket 放在句子里，不放开头：开头的 @ 会被当成回复。
 * 太长时先丢标签行里多出来的标签，再截市场名。
 */
export function storyPost(
  f: StoryFacts,
  o: StoryOutcome,
  lang: StoryLang,
  url: string,
  topic: { category?: string | null; subcategory?: string | null } = {},
): string {
  // 用等宽的占位符量长度，量完再换成真链接。
  const slot = "u".repeat(X_URL_WEIGHT);
  const head = storyHeadline(f, lang);
  const result = storyResult(f, o, lang);
  const tags = buildTags({ ...topic, title: f.title });
  const price = storyCents(f.vwap);
  const zh = lang === "zh";
  const text = (title: string, tagLine: string): string =>
    zh
      ? `${head}。\n\n有个钱包在 @Polymarket 的「${title}」上押 ${f.outcome}，均价 ${price}。\n${result}。\n\n每一笔都在这里：${slot}\n\n${tagLine}`
      : `${head}.\n\nOne wallet on @Polymarket backed ${f.outcome} at an average of ${price} in “${title}”.\n${result}.\n\nEvery fill: ${slot}\n\n${tagLine}`;
  const clean = f.title
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return fitPost(
    [(t) => text(t, tags), (t) => text(t, "#Polymarket")],
    clean,
  ).replace(slot, url);
}

/** 打开 X 的写帖框，文案已经填好。 */
export const xIntentUrl = (text: string): string =>
  `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
