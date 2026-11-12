import { kalshiMid, type KalshiEvent, type KalshiMarket } from "./kalshi";
import type { SnapshotRow } from "./marketSnapshot";

// 跨平台配对:Polymarket 的事件和结果 ↔ Kalshi 的事件和市场(G18 跨平台价差,门 C 的
// 探针 2026-11-12 先用它估过配错率)。
//
// 只看标题文字。先分词：去掉虚词，把常见的写法归一，包括月份缩写、复数和几个固定说法。
// 再按 IDF 加权的余弦相似度打分。左边每一个只认分最高的右边，而且要比第二名高出一截，
// 认不准就不配。最后从高分到低分一对一地分配。
//
// 结果层(多结果事件里的每一档)先去掉同一事件里大多数档都有的「模板词」，剩下的才拿
// 来比，一般是人名、队名、档位。Polymarket 一边只有一个 Yes/No 问题时没有模板可去，
// 改去掉两边事件标题共有的词(「美联储 12 月降息 25 基点吗」对上「Cut 25bps」那一档)。
// 同一个事件里结果名一样的几条腿(体育的胜负盘和让分盘、电竞的整场和单局，都是两队
// 队名)只留市场标题最像事件标题的那一条，一样像就都不配。
// 结果层还核对方向和数字(PR #114 上两轮真跑实测配错过):「低于 68,000」配不上「68,000
// 或以上」;两边名字里都有数字时，一边自己的数字(去掉模板之后剩下的)要出现在另一边的
// 名字里，价位区间配不上价位门槛，模板去掉的年份也躲不过(legsAgree)。
//
// 门 C 实测(2026-11-12,lib/upstreamCanaryProbes.ts 当时的配对探针):Polymarket 前
// 1,000 个市场的 438 个事件配上 126 对，前 40 对里配到结果的 154 对价差中位数 0.5 个
// 百分点,94% 在 5 个百分点以内。有配错的事件(全国大选配到了 D.C. 的选举人票，就是
// 「D.C.」拆成两个单字母丢了),结果层没配上。
//
// 仍是粗配：不认队名和城市名的换说法(「Lakers」和「Los Angeles L」),不认「降息 25
// 基点」和「Cut 25bps」以外的换说法，也不核对两边的结算规则。页面上标明是按标题自动
// 配的，价差大的提示先核对规则。

const STOP = new Set([
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "at",
  "by",
  "to",
  "for",
  "be",
  "will",
  "who",
  "what",
  "which",
  "when",
  "how",
  "is",
  "are",
  "was",
  "and",
  "or",
  "with",
  "this",
  "that",
  "than",
  "from",
  "as",
  "does",
  "do",
  "did",
  "get",
  "any",
  "before",
  "after",
  "between",
  "into",
  "its",
  "it",
  "his",
  "her",
  // 利率类标题里几乎都有,区分不出档位(「Fed cut rates by 25 bps」对「Cut 25bps」)
  "rate",
  "interest",
]);

const MONTHS: Record<string, string> = {
  jan: "january",
  feb: "february",
  mar: "march",
  apr: "april",
  jun: "june",
  jul: "july",
  aug: "august",
  sep: "september",
  sept: "september",
  oct: "october",
  nov: "november",
  dec: "december",
};

/** 整段文字上的固定说法(小写之后、分词之前换)。 */
const PHRASES: [RegExp, string][] = [
  [/\bu\.\s?s\.?(?=\s|$|[^a-z])/g, " us "],
  [/\bunited states\b/g, " us "],
  // 「D.C.」不归一就拆成两个单字母、整个丢掉,和全国的事件分不开(门 C 实测配错过一对)
  [/\bd\.\s?c\.?(?=\s|$|[^a-z])/g, " dc "],
  [/\bdistrict of columbia\b/g, " dc "],
  [/\bnew york city\b/g, " nyc "],
  [/\bfederal reserve\b/g, " fed "],
  [/\bpro basketball\b/g, " nba "],
  [/\bpro football\b/g, " nfl "],
  [/\bpro hockey\b/g, " nhl "],
  [/\bpro baseball\b/g, " mlb "],
  [/\bsuper bowl\b/g, " superbowl "],
  [/\bs&p(\s?500)?\b/g, " spx "],
  [/\bbitcoin\b/g, " btc "],
  [/\bethereum\b/g, " eth "],
  [/\bno change\b/g, " hold "],
  // 「Cut >25bps」和「Cut 25bps」是两档,不归一就分不开
  [/>\s*(?=\d)/g, " over "],
  [/<\s*(?=\d)/g, " under "],
  [/&/g, " and "],
];

/** 单个词的归一。 */
const WORDS: Record<string, string> = {
  presidential: "president",
  mayoral: "mayor",
  gubernatorial: "governor",
  championship: "champion",
  decrease: "cut",
  increase: "hike",
  raise: "hike",
  pause: "hold",
  draw: "tie",
};

/** 一段标题的词(去重,保留第一次出现的顺序)。 */
export function titleTokens(text: string): string[] {
  let s = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, "$1");
  for (const [re, rep] of PHRASES) s = s.replace(re, rep);
  const out: string[] = [];
  for (const word of s.split(/[^a-z0-9]+/)) {
    if (!word) continue;
    // 字母和数字的边界拆开:25bps → 25 bps,q4 → q 4
    for (const part of word.split(/(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)/)) {
      let w = MONTHS[part] ?? part;
      if (STOP.has(w)) continue;
      if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) {
        w = w.slice(0, -1);
      }
      w = WORDS[w] ?? w;
      // 去掉复数、归一之后再查一次虚词(「rates」→「rate」)
      if (STOP.has(w)) continue;
      if (w.length < 2 && !/^\d$/.test(w)) continue;
      out.push(w);
    }
  }
  return [...new Set(out)];
}

export interface IdfTable {
  weights: Map<string, number>;
  /** 表里没有的词(只在一边出现过)给的权重:当它最罕见。 */
  fallback: number;
}

export function idfTable(docs: readonly (readonly string[])[]): IdfTable {
  const df = new Map<string, number>();
  for (const d of docs)
    for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const n = Math.max(1, docs.length);
  const weights = new Map<string, number>();
  for (const [t, c] of df) weights.set(t, Math.log(1 + n / c));
  return { weights, fallback: Math.log(1 + n) };
}

const weightOf = (idf: IdfTable) => (t: string) =>
  idf.weights.get(t) ?? idf.fallback;

/** IDF 加权的余弦相似度(词只看有没有,不看次数),0–1。 */
export function similarity(
  a: readonly string[],
  b: readonly string[],
  idf: IdfTable,
): number {
  const w = weightOf(idf);
  const sa = new Set(a);
  const sb = new Set(b);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const t of sa) {
    const x = w(t) ** 2;
    na += x;
    if (sb.has(t)) dot += x;
  }
  for (const t of sb) nb += w(t) ** 2;
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

export interface TokenDoc<T> {
  item: T;
  tokens: readonly string[];
}

export interface Paired<A, B> {
  a: A;
  b: B;
  score: number;
  /** 左边这一个对右边第二好的分:和 score 差得越多越认得准。 */
  runnerUp: number;
}

export interface PairOpts {
  minScore: number;
  /** 最好的要比第二好的至少高这么多;一样高(重名)就不配。 */
  minMargin: number;
  /**
   * 找候选时跳过右边出现在这么多个以上标题里的词(「2026」「november」「win」这种):
   * 只靠它们才沾上边的那一对本来就过不了线,也分不出第二名。分数照样用全部的词算。
   * 不给就不跳过。两万多个 Kalshi 事件不跳的话,配一轮要好几秒。
   */
  maxPosting?: number;
  /**
   * 左边第 i 个和右边第 j 个能不能配:不能配的那一个既不算候选,也不算第二名。不给就都
   * 能配。结果层拿它核对方向和数字(legsAgree)。
   */
  compatible?: (i: number, j: number) => boolean;
}

/** 右边的倒排索引:配一轮之前建一次。 */
export interface PairIndex<B> {
  right: readonly TokenDoc<B>[];
  sets: Set<string>[];
  norms: number[];
  postings: Map<string, number[]>;
  idf: IdfTable;
}

export function pairIndex<B>(
  right: readonly TokenDoc<B>[],
  idf: IdfTable,
): PairIndex<B> {
  const ix: PairIndex<B> = {
    right,
    sets: [],
    norms: [],
    postings: new Map(),
    idf,
  };
  for (let j = 0; j < right.length; j++) indexDoc(ix, j);
  return ix;
}

function indexDoc<B>(ix: PairIndex<B>, j: number): void {
  const w = weightOf(ix.idf);
  const set = new Set(ix.right[j].tokens);
  let s = 0;
  for (const t of set) {
    s += w(t) ** 2;
    const list = ix.postings.get(t);
    if (list) list.push(j);
    else ix.postings.set(t, [j]);
  }
  ix.sets.push(set);
  ix.norms.push(Math.sqrt(s));
}

interface Cand {
  i: number;
  j: number;
  score: number;
  runnerUp: number;
}

/** 左边一个标题在右边的最好和第二好;过不了线、领先不够是 null。 */
function bestFor<B>(
  i: number,
  tokens: readonly string[],
  ix: PairIndex<B>,
  opts: PairOpts,
): Cand | null {
  const w = weightOf(ix.idf);
  const toks = new Set(tokens);
  let na = 0;
  for (const t of toks) na += w(t) ** 2;
  na = Math.sqrt(na);
  if (na === 0) return null;
  const cap = opts.maxPosting ?? Infinity;
  const cands = new Set<number>();
  for (const t of toks) {
    const list = ix.postings.get(t);
    if (!list || list.length > cap) continue;
    for (const j of list) cands.add(j);
  }
  let best = -1;
  let bestScore = 0;
  let second = 0;
  for (const j of cands) {
    if (ix.norms[j] === 0) continue;
    if (opts.compatible && !opts.compatible(i, j)) continue;
    let dot = 0;
    const set = ix.sets[j];
    for (const t of toks) if (set.has(t)) dot += w(t) ** 2;
    const s = dot / (na * ix.norms[j]);
    if (s > bestScore) {
      second = bestScore;
      bestScore = s;
      best = j;
    } else if (s > second) {
      second = s;
    }
  }
  return best >= 0 &&
    bestScore >= opts.minScore &&
    bestScore - second >= opts.minMargin
    ? { i, j: best, score: bestScore, runnerUp: second }
    : null;
}

/** 从高分到低分一对一地分:右边已经给了更高分的那一对,就不再给别人。 */
function assign<A, B>(
  left: readonly TokenDoc<A>[],
  right: readonly TokenDoc<B>[],
  cands: Cand[],
): Paired<A, B>[] {
  cands.sort((x, y) => y.score - x.score || x.i - y.i);
  const usedLeft = new Set<number>();
  const usedRight = new Set<number>();
  const out: Paired<A, B>[] = [];
  for (const c of cands) {
    if (usedLeft.has(c.i) || usedRight.has(c.j)) continue;
    usedLeft.add(c.i);
    usedRight.add(c.j);
    out.push({
      a: left[c.i].item,
      b: right[c.j].item,
      score: c.score,
      runnerUp: c.runnerUp,
    });
  }
  return out;
}

/**
 * 左边每一个找右边分最高的那个(过线、领先第二名一截),再从高分到低分一对一
 * 地分:右边已经给了更高分的那一对,就不再给别人。
 */
export function pairByTokens<A, B>(
  left: readonly TokenDoc<A>[],
  right: readonly TokenDoc<B>[],
  idf: IdfTable,
  opts: PairOpts,
): Paired<A, B>[] {
  const ix = pairIndex(right, idf);
  const cands: Cand[] = [];
  left.forEach((d, i) => {
    const c = bestFor(i, d.tokens, ix, opts);
    if (c) cands.push(c);
  });
  return assign(left, right, cands);
}

/**
 * 同 pairByTokens,左边每 chunk 个之间 await pause() 一次:引擎和网站在同一个进程里,
 * 一轮配对不能一口气占住事件循环。
 */
export async function pairByTokensAsync<A, B>(
  left: readonly TokenDoc<A>[],
  ix: PairIndex<B>,
  opts: PairOpts,
  pause: () => Promise<void>,
  chunk = 50,
): Promise<Paired<A, B>[]> {
  const cands: Cand[] = [];
  for (let i = 0; i < left.length; i++) {
    if (i > 0 && i % chunk === 0) await pause();
    const c = bestFor(i, left[i].tokens, ix, opts);
    if (c) cands.push(c);
  }
  return assign(left, ix.right, cands);
}

/**
 * 一组标题里大多数(≥ share)都有的词,而且至少三条都有(只有两三条时就是每一条都有);
 * 不到两条时没有模板。只有三条的时候「三条里两条有」不算模板:美联储「Cut >25bps / Cut
 * 25bps / Hold」三档里的「cut」「25」是用来分档的,对阵「A 赢 / 平局 / B 赢」三条里的队名
 * 也是。
 */
export function templateTokens(
  lists: readonly (readonly string[])[],
  share = 0.6,
): Set<string> {
  const out = new Set<string>();
  const n = lists.length;
  if (n < 2) return out;
  const need = Math.max(Math.ceil(share * n - 1e-9), Math.min(n, 3));
  const df = new Map<string, number>();
  for (const l of lists)
    for (const t of new Set(l)) df.set(t, (df.get(t) ?? 0) + 1);
  for (const [t, c] of df) if (c >= need) out.add(t);
  return out;
}

// ---------------------------------------------------------------- Polymarket 一边

/**
 * 配对读的快照字段:gamma 读来的快照行(lib/marketSnapshot.ts)和总表 market_latest 读出来
 * 的行都合得上。
 */
export type PmRow = Pick<
  SnapshotRow,
  | "conditionId"
  | "title"
  | "eventSlug"
  | "eventTitle"
  | "outcome0"
  | "outcome1"
  | "price"
  | "lastTrade"
  | "bid"
  | "ask"
  | "vol24"
  | "shortWindow"
  | "accepting"
>;

export type PmSide = 0 | 1;

export interface PmLeg {
  conditionId: string;
  /** 0 = 第一个结果(Yes/No 市场就是 Yes),1 = 第二个结果。 */
  side: PmSide;
  /** question:Yes/No 市场,名字是问题本身;outcome:两个结果各有名字,名字是结果名。 */
  kind: "question" | "outcome";
  label: string;
  /** 这条腿所在市场的标题(结果名一样的几条腿只留标题最像事件标题的那一条)。 */
  market: string | null;
  /** 这一边的价格(0–1):两边都有挂单取中点,不然退到展示价、最新成交。 */
  mid: number | null;
  twoSided: boolean;
}

export interface PmEvent {
  key: string;
  title: string;
  vol24: number;
  legs: PmLeg[];
  markets: number;
}

/**
 * 一个市场一边的价格。买一卖一是第一个结果的:两边都有挂单(0 < 买一 ≤ 卖一 < 1)取中点,
 * 不然退到展示价、最新成交;第二个结果是 1 减它。读的时候(lib/compareBoard.ts)和配对的
 * 时候用同一个。
 */
export function pmSideMid(
  r: Pick<PmRow, "bid" | "ask" | "price" | "lastTrade">,
  side: PmSide,
): { mid: number | null; twoSided: boolean } {
  const twoSided =
    r.bid != null && r.ask != null && r.bid > 0 && r.ask < 1 && r.ask >= r.bid;
  const m0 = twoSided ? (r.bid! + r.ask!) / 2 : (r.price ?? r.lastTrade);
  const mid = m0 == null ? null : side === 0 ? m0 : 1 - m0;
  return { mid, twoSided };
}

function pmLegs(r: PmRow): PmLeg[] {
  const o0 = r.outcome0?.trim() ?? "";
  const o1 = r.outcome1?.trim() ?? "";
  const leg = (side: PmSide, kind: PmLeg["kind"], label: string): PmLeg => ({
    conditionId: r.conditionId,
    side,
    kind,
    label,
    market: r.title,
    ...pmSideMid(r, side),
  });
  if (o0.toLowerCase() === "yes" && o1.toLowerCase() === "no") {
    return r.title ? [leg(0, "question", r.title)] : [];
  }
  if (!o0 || !o1) return [];
  return [leg(0, "outcome", o0), leg(1, "outcome", o1)];
}

/**
 * 快照的行按事件归组,按事件 24h 成交从大到小。短周期涨跌盘和不再接单的市场不算:前者
 * 几分钟一轮,后者已经停了。
 */
export function pmEventsFromRows(rows: readonly PmRow[]): PmEvent[] {
  const byKey = new Map<string, PmEvent>();
  for (const r of rows) {
    if (r.shortWindow || !r.accepting) continue;
    const key = r.eventSlug ?? `m:${r.conditionId}`;
    let e = byKey.get(key);
    if (!e) {
      e = {
        key,
        title: r.eventTitle ?? r.title ?? key,
        vol24: 0,
        legs: [],
        markets: 0,
      };
      byKey.set(key, e);
    }
    e.vol24 += r.vol24 ?? 0;
    e.markets++;
    e.legs.push(...pmLegs(r));
  }
  return [...byKey.values()].sort((a, b) => b.vol24 - a.vol24);
}

// ---------------------------------------------------------------- 结果层的方向和数字

/** 纯数字的词:价位、日期、年份、百分比、让分都分成这样的词(「$68,000」→「68000」)。 */
const numberTokens = (tokens: readonly string[]): Set<string> =>
  new Set(tokens.filter((t) => /^\d+$/.test(t)));

/** 往上和往下的说法(「>」「<」分词时已经换成 over、under,「at least」只剩 least)。 */
const UP_WORDS = new Set([
  "above",
  "over",
  "greater",
  "more",
  "higher",
  "least",
  "exceed",
]);
const DOWN_WORDS = new Set(["below", "under", "less", "lower", "fewer", "dip"]);

/** 一个名字往哪边:1 = 高于、以上;-1 = 低于、以下;0 = 没说,或者两边都说了。 */
export function direction(tokens: readonly string[]): -1 | 0 | 1 {
  let up = false;
  let down = false;
  for (const t of tokens) {
    if (UP_WORDS.has(t)) up = true;
    else if (DOWN_WORDS.has(t)) down = true;
  }
  return up === down ? 0 : up ? 1 : -1;
}

/** 结果层一条腿拿来核对的:名字的方向、名字里所有的数字、这一档自己的数字。 */
export interface LegFacts {
  dir: -1 | 0 | 1;
  all: ReadonlySet<string>;
  own: ReadonlySet<string>;
}

/** raw 是名字分出来的全部词,kept 是去掉模板(和共有的词)之后拿来打分的那些。 */
export function legFacts(
  raw: readonly string[],
  kept: readonly string[],
): LegFacts {
  return {
    dir: direction(raw),
    all: numberTokens(raw),
    own: numberTokens(kept),
  };
}

/**
 * 两条腿能不能配(PR #114 上两轮真跑实测配错过,才加的):
 * - 方向相反的不配:「less than $68,000」和「$68,000 or above」问的正好相反(差了 98¢)。
 * - 两边名字里都有数字时,Kalshi 那一档自己的数字(去掉模板之后剩下的)都要出现在
 *   Polymarket 的名字里,Polymarket 自己的数字也都要出现在 Kalshi 的名字里:区间
 *   「between $66,000 and $68,000」配不上门槛「$68,000 or above」;模板去掉了 Kalshi 那边
 *   的年份也躲不过(「by November 30」配不上「Before Nov 1, 2027」,差了 49¢)。
 * - lone:Polymarket 一边只有一个问题。问题里常多一个日期,它自己的数字有一个出现在
 *   Kalshi 的名字里就行(「above $100,000 on December 31」对「Above $100,000」)。
 * 只有一边名字里有数字的不核对数字:Kalshi「Hold」对「No change … after December 2026
 * meeting」。
 */
export function legsAgree(pm: LegFacts, k: LegFacts, lone = false): boolean {
  if (pm.dir * k.dir < 0) return false;
  if (pm.all.size === 0 || k.all.size === 0) return true;
  for (const t of k.own) if (!pm.all.has(t)) return false;
  if (pm.own.size === 0) return true;
  let hit = 0;
  for (const t of pm.own) if (k.all.has(t)) hit++;
  return lone ? hit > 0 : hit === pm.own.size;
}

// ---------------------------------------------------------------- 事件层

export const EVENT_PAIR_OPTS: PairOpts = { minScore: 0.5, minMargin: 0.05 };
export const LEG_PAIR_OPTS: PairOpts = { minScore: 0.5, minMargin: 0.1 };

export const pmEventTokens = (e: PmEvent): string[] => titleTokens(e.title);
export const kalshiEventTokens = (e: KalshiEvent): string[] =>
  titleTokens(`${e.title} ${e.subTitle ?? ""}`);

/** 两万多个 Kalshi 事件时找候选跳过的常见词:右边百分之一以上的标题里都有(至少 200 个)。 */
export const eventMaxPosting = (kalshiEvents: number): number =>
  Math.max(200, Math.ceil(kalshiEvents * 0.01));

/**
 * 事件配对:多元组合事件不参加。tokensOf 给 Kalshi 一边的词(引擎那条循环把两万多个
 * 事件的词缓存着,不每一轮重新分词);不给就现分。
 */
export function pairEvents(
  pm: readonly PmEvent[],
  kalshi: readonly KalshiEvent[],
  opts: PairOpts = EVENT_PAIR_OPTS,
  tokensOf: (e: KalshiEvent) => readonly string[] = kalshiEventTokens,
): Paired<PmEvent, KalshiEvent>[] {
  const left = pm.map((item) => ({ item, tokens: pmEventTokens(item) }));
  const right = kalshi
    .filter((e) => !e.multivariate)
    .map((item) => ({ item, tokens: tokensOf(item) }));
  const idf = idfTable([...left, ...right].map((d) => d.tokens));
  return pairByTokens(left, right, idf, opts);
}

/** 建 Kalshi 一边的索引时,每这么多个标题让出一次事件循环。 */
const INDEX_CHUNK = 5_000;

/**
 * Kalshi 一边事件的倒排索引(引擎那条循环按目录的版本缓存它,目录不变就不重建)。IDF
 * 只按 Kalshi 的标题算:左边几百个 Polymarket 事件放不放进去差不了多少,放进去索引就
 * 每一轮都得重建。只在 Polymarket 一边出现的词按最罕见算(idfTable 的 fallback)。四万个
 * 标题建一次一百来毫秒,所以分段建、段与段之间 await pause()。
 */
export async function kalshiEventIndex(
  docs: readonly TokenDoc<KalshiEvent>[],
  pause: () => Promise<void> = async () => {},
): Promise<PairIndex<KalshiEvent>> {
  const right = docs.filter((d) => !d.item.multivariate);
  const df = new Map<string, number>();
  for (let i = 0; i < right.length; i++) {
    if (i > 0 && i % INDEX_CHUNK === 0) await pause();
    for (const t of new Set(right[i].tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const n = Math.max(1, right.length);
  const weights = new Map<string, number>();
  for (const [t, c] of df) weights.set(t, Math.log(1 + n / c));
  const ix: PairIndex<KalshiEvent> = {
    right,
    sets: [],
    norms: [],
    postings: new Map(),
    idf: { weights, fallback: Math.log(1 + n) },
  };
  for (let j = 0; j < right.length; j++) {
    if (j % INDEX_CHUNK === 0) await pause();
    indexDoc(ix, j);
  }
  return ix;
}

/**
 * 引擎那条循环用的事件配对:和 pairEvents 同一套打分,找候选时跳过常见词
 * (eventMaxPosting),左边分段算、段与段之间让出事件循环。
 */
export function pairEventsAsync(
  pm: readonly PmEvent[],
  ix: PairIndex<KalshiEvent>,
  pause: () => Promise<void>,
): Promise<Paired<PmEvent, KalshiEvent>[]> {
  const left = pm.map((item) => ({ item, tokens: pmEventTokens(item) }));
  return pairByTokensAsync(
    left,
    ix,
    { ...EVENT_PAIR_OPTS, maxPosting: eventMaxPosting(ix.right.length) },
    pause,
  );
}

// ---------------------------------------------------------------- 结果层

export interface LegPair {
  pm: PmLeg;
  kalshi: KalshiMarket;
  /** 两边各只有一条腿时直接配上,score 记事件层的分。 */
  single: boolean;
  score: number;
  pmMid: number | null;
  kalshiMid: number | null;
  /** Kalshi 减 Polymarket,0–1 的价格差;一边没价是 null。 */
  gap: number | null;
  /** 两边都有买一卖一。 */
  bothTwoSided: boolean;
}

const OPEN_STATUS = new Set(["active", "open"]);

/** 还在交易的 Kalshi 市场:status 认不出时不排除。 */
export const kalshiOpen = (m: KalshiMarket): boolean =>
  m.status == null || OPEN_STATUS.has(m.status.toLowerCase());

/** Kalshi 一个市场拿来配结果的名字:yes_sub_title,没有退到 title。 */
export const kalshiLegLabel = (m: KalshiMarket): string | null =>
  m.yesSubTitle ?? m.title;

/** 那个名字的词:yes_sub_title 分不出词(全是虚词)时也退到 title。 */
function kalshiLegTokens(m: KalshiMarket): string[] {
  const sub = m.yesSubTitle ? titleTokens(m.yesSubTitle) : [];
  return sub.length > 0 ? sub : titleTokens(m.title ?? "");
}

function legPair(
  pm: PmLeg,
  k: KalshiMarket,
  single: boolean,
  score: number,
): LegPair {
  const km = kalshiMid(k);
  return {
    pm,
    kalshi: k,
    single,
    score,
    pmMid: pm.mid,
    kalshiMid: km,
    gap: pm.mid != null && km != null ? km - pm.mid : null,
    bothTwoSided: pm.twoSided && k.yesBid != null && k.yesAsk != null,
  };
}

function jaccard(a: readonly string[], b: ReadonlySet<string>): number {
  const sa = new Set(a);
  let both = 0;
  for (const t of sa) if (b.has(t)) both++;
  const union = sa.size + b.size - both;
  return union > 0 ? both / union : 0;
}

/**
 * 结果名(分词以后)一样的几条腿只留一条:所在市场的标题和事件标题最像的那个(体育的
 * 胜负盘一般就叫事件名,让分盘、大小分、电竞的单局都多几个字)。一样像的就都不留:分不
 * 出哪一条是对得上 Kalshi 那一档的。
 */
export function distinctLegs(pm: PmEvent): PmLeg[] {
  const groups = new Map<string, PmLeg[]>();
  const order: string[] = [];
  for (const leg of pm.legs) {
    const key = [...titleTokens(leg.label)].sort().join(" ");
    const g = groups.get(key);
    if (g) g.push(leg);
    else {
      groups.set(key, [leg]);
      order.push(key);
    }
  }
  const eventToks = new Set(pmEventTokens(pm));
  const out: PmLeg[] = [];
  for (const key of order) {
    const g = groups.get(key)!;
    if (g.length === 1) {
      out.push(g[0]);
      continue;
    }
    const scored = g
      .map((leg) => ({
        leg,
        s: jaccard(titleTokens(leg.market ?? ""), eventToks),
      }))
      .sort((x, y) => y.s - x.s);
    if (scored[0].s > scored[1].s) out.push(scored[0].leg);
  }
  return out;
}

/** 一对事件里的结果配对。eventScore 是事件层的分。 */
export function pairLegs(
  pm: PmEvent,
  kalshi: KalshiEvent,
  markets: readonly KalshiMarket[],
  eventScore: number,
): LegPair[] {
  const open = markets.filter(kalshiOpen);
  const legs = distinctLegs(pm);
  if (legs.length === 0 || open.length === 0) return [];
  // 两边事件标题共有的词
  const titleShared = new Set<string>();
  const pmTitle = new Set(pmEventTokens(pm));
  for (const t of kalshiEventTokens(kalshi))
    if (pmTitle.has(t)) titleShared.add(t);
  const pmRaw = legs.map((l) => titleTokens(l.label));
  const kRaw = open.map(kalshiLegTokens);
  if (legs.length === 1 && open.length === 1) {
    // 各只一个:按事件的分直接配,只核对方向和数字(「above $100,000」配不上「Above
    // $95,000」);两边事件标题共有的词不算谁自己的
    const notShared = (t: string) => !titleShared.has(t);
    const ok = legsAgree(
      legFacts(pmRaw[0], pmRaw[0].filter(notShared)),
      legFacts(kRaw[0], kRaw[0].filter(notShared)),
      true,
    );
    return ok ? [legPair(legs[0], open[0], true, eventScore)] : [];
  }
  // Polymarket 一边是单独一个问题时,它没有模板可去,改去掉两边事件标题共有的词和 Kalshi
  // 那几档的模板词(「Will the Fed cut rates by 25 bps in December?」只剩「cut」,对上
  // 「Cut 25bps」那一档去掉模板之后的「cut」)。有好几条腿时模板词已经去掉了该去的,再去
  // 共有的词会把对阵双方的名字也去掉(门 C 实测 UFC、板球、电竞的「A vs B」全配不上)。
  const pmTpl = templateTokens(pmRaw);
  const kTpl = templateTokens(kRaw);
  const loneQuestion = legs.length === 1 && legs[0].kind === "question";
  const shared = new Set<string>();
  if (loneQuestion) {
    for (const t of titleShared) shared.add(t);
    for (const t of kTpl) shared.add(t);
  }
  const left = legs.map((item, i) => ({
    item,
    tokens: pmRaw[i].filter((t) => !pmTpl.has(t) && !shared.has(t)),
  }));
  const right = open.map((item, j) => ({
    item,
    tokens: kRaw[j].filter((t) => !kTpl.has(t) && !shared.has(t)),
  }));
  const pmFacts = left.map((d, i) => legFacts(pmRaw[i], d.tokens));
  const kFacts = right.map((d, j) => legFacts(kRaw[j], d.tokens));
  const idf = idfTable([...left, ...right].map((d) => d.tokens));
  return pairByTokens(left, right, idf, {
    ...LEG_PAIR_OPTS,
    compatible: (i, j) => legsAgree(pmFacts[i], kFacts[j], loneQuestion),
  }).map((p) => legPair(p.a, p.b, false, p.score));
}

export interface GapStats {
  /** 两边都有价的结果对。 */
  n: number;
  medianAbs: number | null;
  within5: number;
  within10: number;
  over25: number;
}

/** 价差的分布(按绝对值;单位是 0–1 的价格,5 个百分点 = 0.05)。 */
export function gapStats(pairs: readonly LegPair[]): GapStats {
  const abs = pairs
    .map((p) => p.gap)
    .filter((g): g is number => g != null)
    .map(Math.abs)
    .sort((a, b) => a - b);
  const n = abs.length;
  const median =
    n === 0
      ? null
      : n % 2 === 1
        ? abs[(n - 1) / 2]
        : (abs[n / 2 - 1] + abs[n / 2]) / 2;
  const eps = 1e-9;
  return {
    n,
    medianAbs: median,
    within5: abs.filter((g) => g <= 0.05 + eps).length,
    within10: abs.filter((g) => g <= 0.1 + eps).length,
    over25: abs.filter((g) => g > 0.25 + eps).length,
  };
}
