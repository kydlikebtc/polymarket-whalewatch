import { kalshiMid, type KalshiEvent, type KalshiMarket } from "./kalshi";
import type { SnapshotRow } from "./marketSnapshot";

// 跨平台配对:Polymarket 的事件和结果 ↔ Kalshi 的事件和市场(G18 的前置探针,门 C,
// 2026-11-12)。
//
// 只看标题文字。先分词：去掉虚词，把常见的写法归一，包括月份缩写、复数和几个固定说法。
// 再按 IDF 加权的余弦相似度打分。左边每一个只认分最高的右边，而且要比第二名高出一截，
// 认不准就不配。最后从高分到低分一对一地分配。
//
// 结果层(多结果事件里的每一档)先去掉两样词：同一事件里大多数档都有的「模板词」，
// 以及两边事件标题共有的词。剩下的才拿来比，一般是人名、队名、档位。
//
// 这是探针用的粗配：不认队名缩写，不认「降息 25 基点」和「Cut 25bps」这种换说法，
// 也不核对两边的结算规则。配上的结果价格对不对得上，是探针拿来估计配错率的办法。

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
  const w = weightOf(idf);
  const norm = (toks: Iterable<string>) => {
    let s = 0;
    for (const t of toks) s += w(t) ** 2;
    return Math.sqrt(s);
  };
  const rightSets = right.map((d) => new Set(d.tokens));
  const rightNorms = rightSets.map(norm);
  const index = new Map<string, number[]>();
  rightSets.forEach((set, j) => {
    for (const t of set) {
      const list = index.get(t);
      if (list) list.push(j);
      else index.set(t, [j]);
    }
  });
  const cands: { i: number; j: number; score: number; runnerUp: number }[] = [];
  left.forEach((d, i) => {
    const toks = new Set(d.tokens);
    const na = norm(toks);
    if (na === 0) return;
    const dot = new Map<number, number>();
    for (const t of toks) {
      const x = w(t) ** 2;
      for (const j of index.get(t) ?? []) dot.set(j, (dot.get(j) ?? 0) + x);
    }
    let best = -1;
    let bestScore = 0;
    let second = 0;
    for (const [j, v] of dot) {
      const s = rightNorms[j] > 0 ? v / (na * rightNorms[j]) : 0;
      if (s > bestScore) {
        second = bestScore;
        bestScore = s;
        best = j;
      } else if (s > second) {
        second = s;
      }
    }
    if (
      best >= 0 &&
      bestScore >= opts.minScore &&
      bestScore - second >= opts.minMargin
    ) {
      cands.push({ i, j: best, score: bestScore, runnerUp: second });
    }
  });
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

/** 一组标题里大多数(≥ share)都有的词;不到两条时没有模板。 */
export function templateTokens(
  lists: readonly (readonly string[])[],
  share = 0.6,
): Set<string> {
  const out = new Set<string>();
  if (lists.length < 2) return out;
  const df = new Map<string, number>();
  for (const l of lists)
    for (const t of new Set(l)) df.set(t, (df.get(t) ?? 0) + 1);
  for (const [t, c] of df) if (c / lists.length >= share) out.add(t);
  return out;
}

// ---------------------------------------------------------------- Polymarket 一边

export interface PmLeg {
  conditionId: string;
  /** 这条腿的名字:Yes/No 市场是问题本身,两个结果的市场是结果名。 */
  label: string;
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

function pmLegs(r: SnapshotRow): PmLeg[] {
  const twoSided =
    r.bid != null && r.ask != null && r.bid > 0 && r.ask < 1 && r.ask >= r.bid;
  const mid = twoSided ? (r.bid! + r.ask!) / 2 : (r.price ?? r.lastTrade);
  const o0 = r.outcome0?.trim() ?? "";
  const o1 = r.outcome1?.trim() ?? "";
  if (o0.toLowerCase() === "yes" && o1.toLowerCase() === "no") {
    return r.title
      ? [{ conditionId: r.conditionId, label: r.title, mid, twoSided }]
      : [];
  }
  if (!o0 || !o1) return [];
  return [
    { conditionId: r.conditionId, label: o0, mid, twoSided },
    {
      conditionId: r.conditionId,
      label: o1,
      mid: mid == null ? null : 1 - mid,
      twoSided,
    },
  ];
}

/**
 * 全市场快照的行按事件归组,按事件 24h 成交从大到小。短周期涨跌盘和不再接单的
 * 市场不算:前者几分钟一轮,后者已经停了。
 */
export function pmEventsFromRows(rows: readonly SnapshotRow[]): PmEvent[] {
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

// ---------------------------------------------------------------- 事件层

export const EVENT_PAIR_OPTS: PairOpts = { minScore: 0.5, minMargin: 0.05 };
export const LEG_PAIR_OPTS: PairOpts = { minScore: 0.5, minMargin: 0.1 };

export const pmEventTokens = (e: PmEvent): string[] => titleTokens(e.title);
export const kalshiEventTokens = (e: KalshiEvent): string[] =>
  titleTokens(`${e.title} ${e.subTitle ?? ""}`);

/** 事件配对:多元组合事件不参加。 */
export function pairEvents(
  pm: readonly PmEvent[],
  kalshi: readonly KalshiEvent[],
  opts: PairOpts = EVENT_PAIR_OPTS,
): Paired<PmEvent, KalshiEvent>[] {
  const left = pm.map((item) => ({ item, tokens: pmEventTokens(item) }));
  const right = kalshi
    .filter((e) => !e.multivariate)
    .map((item) => ({ item, tokens: kalshiEventTokens(item) }));
  const idf = idfTable([...left, ...right].map((d) => d.tokens));
  return pairByTokens(left, right, idf, opts);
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

/** 一对事件里的结果配对。eventScore 是事件层的分。 */
export function pairLegs(
  pm: PmEvent,
  kalshi: KalshiEvent,
  markets: readonly KalshiMarket[],
  eventScore: number,
): LegPair[] {
  const open = markets.filter(kalshiOpen);
  if (pm.legs.length === 0 || open.length === 0) return [];
  if (pm.legs.length === 1 && open.length === 1) {
    return [legPair(pm.legs[0], open[0], true, eventScore)];
  }
  const pmTitle = new Set(pmEventTokens(pm));
  const shared = new Set(
    kalshiEventTokens(kalshi).filter((t) => pmTitle.has(t)),
  );
  const pmRaw = pm.legs.map((l) => titleTokens(l.label));
  const kRaw = open.map((m) => {
    const sub = m.yesSubTitle ? titleTokens(m.yesSubTitle) : [];
    return sub.length > 0 ? sub : titleTokens(m.title ?? "");
  });
  const pmTpl = templateTokens(pmRaw);
  const kTpl = templateTokens(kRaw);
  const left = pm.legs.map((item, i) => ({
    item,
    tokens: pmRaw[i].filter((t) => !pmTpl.has(t) && !shared.has(t)),
  }));
  const right = open.map((item, j) => ({
    item,
    tokens: kRaw[j].filter((t) => !kTpl.has(t) && !shared.has(t)),
  }));
  const idf = idfTable([...left, ...right].map((d) => d.tokens));
  return pairByTokens(left, right, idf, LEG_PAIR_OPTS).map((p) =>
    legPair(p.a, p.b, false, p.score),
  );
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
