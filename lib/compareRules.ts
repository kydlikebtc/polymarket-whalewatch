// 跨平台价差(/compare,Coinglass 方向第五期 G18,2026-11-12)的口径、行的形状和几个页面
// 也要用的小函数。不碰库,浏览器里也能 import;读取层是 lib/compareBoard.ts,那条循环是
// lib/kalshiSweep.ts。

/** Kalshi 的报价这么久以内的才列:那条循环 10 分钟一轮,三轮没读到就不用了。 */
export const COMPARE_QUOTE_FRESH_SEC = 30 * 60;
/** 价差(绝对值)超过这么多(10 个百分点)标一句「先核对两边的规则」。 */
export const COMPARE_BIG_GAP = 0.1;
/** 地址栏里这一页自己的参数。 */
export const COMPARE_PARAM = {
  gap: "gap",
  both: "both",
  sort: "sort",
  dir: "dir",
} as const;
/** 「价差至少」那一档:0 = 全部,单位是 0–1 的价格(0.05 = 5 个百分点)。 */
export const GAP_FLOORS = [0, 0.02, 0.05, 0.1] as const;
export type GapFloor = (typeof GAP_FLOORS)[number];

export interface CompareRow {
  // ---- Polymarket 一边(价格从行情快照现读)
  conditionId: string;
  /** 0 = 第一个结果(Yes/No 市场就是 Yes),1 = 第二个结果。 */
  side: 0 | 1;
  /** question:Yes/No 市场,比的是 Yes;outcome:两个结果各有名字,比的是这一个结果。 */
  kind: "question" | "outcome";
  /** 事件的键:事件 slug,市场不在任何事件里时是「m:conditionId」。 */
  eventKey: string;
  eventSlug: string | null;
  eventTitle: string;
  marketSlug: string | null;
  marketTitle: string | null;
  /** 这一边的名字:Yes/No 市场是问题本身,两个结果的市场是结果名。 */
  label: string;
  category: string | null;
  subcategory: string | null;
  /** 0–1:买一卖一都有取中点,不然退到展示价、最新成交(lib/kalshiPairing.ts 的 pmSideMid)。 */
  pmPrice: number | null;
  pmTwoSided: boolean;
  /** 这个市场、这个事件(快照里的市场合计)的 24h 成交,美元。 */
  pmVol24: number | null;
  eventVol24: number;
  endTs: number | null;
  // ---- Kalshi 一边(那条循环最近一次读的)
  ticker: string;
  eventTicker: string;
  seriesTicker: string | null;
  kalshiTitle: string;
  kalshiSub: string | null;
  /** 那个市场的名字(yes_sub_title,没有是 title)。 */
  kalshiLabel: string | null;
  /** 0–1:买一卖一都有取中点,不然退到最新成交。 */
  kalshiPrice: number | null;
  kalshiBid: number | null;
  kalshiAsk: number | null;
  kalshiTwoSided: boolean;
  /** 24h 成交、未平仓量,单位是张(一张到期付 $1)。 */
  kalshiVol24: number | null;
  kalshiOi: number | null;
  closeTs: number | null;
  quotedAt: number;
  // ---- 配对
  /** 两边各只有一个市场,直接配上的(分数是事件的)。 */
  single: boolean;
  eventScore: number;
  legScore: number;
  /** Kalshi 减 Polymarket(0–1 的价格差);一边没价是 null。 */
  gap: number | null;
}

export interface CompareBoard {
  nowSec: number;
  /** 默认按 Polymarket 事件的 24h 成交、再按市场的成交从大到小。 */
  rows: CompareRow[];
  /** 行情快照最新一轮的时刻;一行都没有是 null。 */
  asOf: number | null;
  /** 快照停了(最近一轮比 20 分钟还旧)。 */
  stale: boolean;
  /** 那条循环最近一轮读到报价的时刻;null = 还没读到过。 */
  passAt: number | null;
  /** 读到过,但超过 40 分钟没再读到。 */
  passStale: boolean;
  /** 那条循环最近一轮:目录里几个事件、最近一次翻完目录是什么时候、配上几个事件。 */
  run: {
    startedAt: number;
    catalogEvents: number;
    catalogAt: number | null;
    pmEvents: number;
    eventPairs: number;
    quotedEvents: number;
  } | null;
}

/**
 * 链回 Kalshi 的地址:系列页(kalshi.com/markets/<系列票号,小写>),那里列着这个系列正在
 * 交易的事件。没有系列票号时退到事件票号的第一段(Kalshi 的事件票号是「系列-日期」)。
 */
export function kalshiPageUrl(
  seriesTicker: string | null,
  eventTicker: string,
): string {
  const series = (seriesTicker ?? eventTicker.split("-")[0]).toLowerCase();
  return `https://kalshi.com/markets/${encodeURIComponent(series)}`;
}

export interface CompareStats {
  /** 列出来的事件、结果对、其中两边都有价的。 */
  events: number;
  pairs: number;
  priced: number;
  /** 价差绝对值的中位数(0–1);一对都没有是 null。 */
  medianAbs: number | null;
  /** 5 个百分点以内的、超过 10 个百分点的。 */
  within5: number;
  over10: number;
}

export function compareStats(rows: readonly CompareRow[]): CompareStats {
  const abs = rows
    .map((r) => r.gap)
    .filter((g): g is number => g != null)
    .map(Math.abs)
    .sort((a, b) => a - b);
  const n = abs.length;
  const eps = 1e-9;
  return {
    events: new Set(rows.map((r) => r.eventKey)).size,
    pairs: rows.length,
    priced: n,
    medianAbs:
      n === 0
        ? null
        : n % 2 === 1
          ? abs[(n - 1) / 2]
          : (abs[n / 2 - 1] + abs[n / 2]) / 2,
    within5: abs.filter((g) => g <= 0.05 + eps).length,
    over10: abs.filter((g) => g > COMPARE_BIG_GAP + eps).length,
  };
}

/** 价差至少这么多(绝对值);floor 为 0 时没价的也列。 */
export function meetsGapFloor(
  r: Pick<CompareRow, "gap">,
  floor: GapFloor,
): boolean {
  if (floor === 0) return true;
  return r.gap != null && Math.abs(r.gap) >= floor - 1e-9;
}

/** 两边都有买一卖一(中间价不是退到展示价、最新成交算的)。 */
export const bothTwoSided = (
  r: Pick<CompareRow, "pmTwoSided" | "kalshiTwoSided">,
): boolean => r.pmTwoSided && r.kalshiTwoSided;
