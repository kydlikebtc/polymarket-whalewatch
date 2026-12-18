import type { LadderInversionBoard } from "./ladderBoard";
import type { SettlingPhase } from "./calendarRules";
import { takerFeeUsd } from "./fees";

// 尾盘年化与加总偏离(/yield,Coinglass 方向第三期 ④ G16 + G17,2026-11-11)的口径和接口
// 的形状。页面(浏览器)、读取层(lib/yieldBoard.ts)和引擎里那条循环(lib/yieldSweep.ts)
// 共用;只依赖两个不带依赖的模块(lib/fees.ts、lib/calendarRules.ts),打进浏览器的包
// 不会带上读库的代码。
//
// 两张表,都是 Coinglass 资金费率那一类表在预测市场里的对应物:
//
//   尾盘年化(G16)  领先一边已经在 90¢ 以上、写明了截止时间的市场:按那一边的卖一买进、
//                   拿到结算能多拿几分,扣掉吃单手续费,再按离截止还有多久折成单利年化。
//                   旁边写结算进度、是不是负风险盘、卖一挂了多少钱。
//   加总偏离(G17)  负风险事件(结果互斥、至多一个是 Yes):把每个结果的 Yes 按卖一各买
//                   一股要花多少、按买一各卖一股能收多少。列出来的结果里有一个赢,一整套
//                   Yes 到结算就正好值 $1,买齐的总价低于 $1、或者卖齐的总收入高于 $1 才
//                   有偏离可言,扣费以后往往就没了。
//
// 只是展示和研究读数:不是建议,不写 alerts,不进战绩、评分、信号总线和推送。

/** 领先一边的价格不低于这个才算「尾盘」。 */
export const TAIL_MIN_PRICE = 0.9;
export const DAY_SEC = 86_400;
export const YEAR_SEC = 365 * DAY_SEC;

/** 引擎里那条循环每 10 分钟一轮(负风险事件的加总和尾盘市场的盘口一起读)。 */
export const YIELD_STEP_SEC = 600;
/** 一轮最多读多少个负风险事件(按事件 24h 成交从大到小)。 */
export const NEG_SUM_EVENTS_MAX = 150;
/** 一轮最多给多少个尾盘市场读盘口(年化从高到低,已过截止的排在后面)。 */
export const TAIL_BOOK_MAX = 300;
/** 卖一深度:从最优的卖价往上这么多美分以内挂着的钱。 */
export const TAIL_DEPTH_CENTS = 1;
/** 加总、盘口的读数这么久以内才拿来用;更旧的当没读到。 */
export const NEG_SUM_FRESH_SEC = 30 * 60;
export const TAIL_BOOK_FRESH_SEC = 30 * 60;

/** 页面自己在地址栏里的参数(全局筛选的 cat、watch 由 app/filters/ 读写)。 */
export const YIELD_PARAM = {
  end: "end",
  sort: "sort",
  dir: "dir",
  sumSort: "ssort",
  sumDir: "sdir",
  rewardSort: "rsort",
  rewardDir: "rdir",
} as const;

/** 尾盘表只列离截止还有多久的:默认 1 天以上(更短的,一点差价就折出几千 % 的年化)。 */
export const TAIL_SPANS = ["1d", "7d", "all"] as const;
export type TailSpan = (typeof TAIL_SPANS)[number];
export const DEFAULT_TAIL_SPAN: TailSpan = "1d";
export const TAIL_SPAN_SEC: Record<Exclude<TailSpan, "all">, number> = {
  "1d": DAY_SEC,
  "7d": 7 * DAY_SEC,
};

// ---------------------------------------------------------------- 尾盘年化

/** 算一个市场的尾盘读数要的那几样(行情快照 market_latest 的一行)。 */
export interface TailInput {
  /** 第一个结果的展示价、第二个结果的展示价,0–1。 */
  price: number | null;
  price1: number | null;
  /** 第一个结果的买一、卖一。 */
  bid: number | null;
  ask: number | null;
  endTs: number | null;
  accepting: boolean;
  shortWindow: boolean;
  feesEnabled: boolean;
  feeRate: number | null;
  feeExponent: number | null;
  /** 开没开持仓奖励;null / 没有 = 看不出来。 */
  holdingRewards?: boolean | null;
}

export interface TailEntry {
  /** 领先的是第几个结果(0 / 1)。 */
  side: 0 | 1;
  /** 领先一边的展示价。 */
  lead: number;
  /** 买进价:领先那一边的卖一(第二个结果的卖一 = 1 − 第一个结果的买一)。 */
  entry: number;
  /** 买一股的吃单手续费(美元);null = 算不出来(开了收费,费率却读不懂)。 */
  fee: number | null;
  /** 买进拿到结算的收益率,扣过手续费;fee 是 null 时也是 null。 */
  ret: number | null;
  /** 离写明的截止时间还有多少秒;负数 = 已经过了截止,在等结算。 */
  secs: number;
  /** 单利年化(ret × 一年 ÷ 剩下的时间);已过截止、或 ret 是 null 时是 null。 */
  apr: number | null;
}

export type FeeInput = Pick<
  TailInput,
  "feesEnabled" | "feeRate" | "feeExponent"
>;

/**
 * 一股的吃单手续费(美元):费率 × p × (1 − p),和 lib/fees.ts 同一套判据(只认见过的
 * 指数 1;开了收费、费率却读不懂是 null)。卖出按同一个公式算。价格到了 0 或 1 时公式
 * 给 0;lib/fees.ts 算的是按金额买,不收这两个价,这里先接住。
 */
export function feePerShare(price: number, r: FeeInput): number | null {
  const schedule =
    r.feeRate != null && r.feeExponent != null
      ? {
          exponent: r.feeExponent,
          rate: r.feeRate,
          takerOnly: true,
          rebateRate: null,
        }
      : null;
  if (r.feesEnabled && schedule?.exponent === 1 && (price <= 0 || price >= 1)) {
    return 0;
  }
  return takerFeeUsd({
    sizeUsd: price,
    price,
    feesEnabled: r.feesEnabled,
    schedule,
  });
}

/**
 * 按展示价看领先的是哪一边、多少;两边都不到 90¢ 是 null。第二个结果没有展示价时
 * 拿 1 减第一个的。
 */
export function tailLead(
  r: Pick<TailInput, "price" | "price1">,
): { side: 0 | 1; lead: number } | null {
  if (r.price == null) return null;
  // 浮点:1 − 0.9 比 0.1 小一点点,两头各放 1e-9,正好 90¢ 的两边都算。
  if (r.price >= TAIL_MIN_PRICE - 1e-9) return { side: 0, lead: r.price };
  if (r.price <= 1 - TAIL_MIN_PRICE + 1e-9) {
    return { side: 1, lead: r.price1 ?? 1 - r.price };
  }
  return null;
}

/** 这个市场排得进尾盘表的前提:收单、不是短周期盘、写明了截止时间(价格另看)。 */
export const tailEligible = (
  r: Pick<TailInput, "accepting" | "shortWindow" | "endTs">,
): boolean => r.accepting && !r.shortWindow && r.endTs != null;

/**
 * 一个市场的尾盘读数;不是尾盘(没有一边到 90¢)、不收单、短周期盘、没有截止时间、
 * 领先那一边没有卖一,都是 null。买进价到了 $1 也是 null:拿到结算一分不多。
 */
export function tailEntry(r: TailInput, nowSec: number): TailEntry | null {
  if (!tailEligible(r) || r.endTs == null) return null;
  const head = tailLead(r);
  if (!head) return null;
  const { side, lead } = head;
  let entry = side === 0 ? r.ask : r.bid == null ? null : 1 - r.bid;
  if (entry == null || !(entry > 0) || entry >= 1) return null;
  // 浮点:1 − 0.03 不正好是 0.97,写成万分之一的整数再回来。
  entry = Math.round(entry * 10_000) / 10_000;
  const fee = feePerShare(entry, r);
  const ret = fee == null ? null : (1 - entry - fee) / (entry + fee);
  const secs = r.endTs - nowSec;
  const apr = ret != null && secs > 0 ? (ret * YEAR_SEC) / secs : null;
  return { side, lead, entry, fee, ret, secs, apr };
}

/**
 * 一轮读盘口的先后:年化从高到低,算不出年化的(已过截止、手续费读不懂)按收益率排在
 * 后面。收益率不是正的不读(拿到结算也不多拿)。
 */
export function tailBookOrder(a: TailEntry, b: TailEntry): number {
  if (a.apr != null || b.apr != null) {
    if (a.apr == null) return 1;
    if (b.apr == null) return -1;
    if (b.apr !== a.apr) return b.apr - a.apr;
  }
  return (b.ret ?? -1) - (a.ret ?? -1);
}

/** 这一行值不值得列:收益率是正的,或者算不出来(要照实写「手续费不明」)。 */
export const tailListable = (e: TailEntry): boolean =>
  e.ret == null || e.ret > 0;

// ---------------------------------------------------------------- 持仓奖励

/**
 * 持仓奖励(下一轮脑暴 W5,2026-12-11):开了奖励的市场,拿着仓位的人,Polymarket 每小时随机抽
 * 一次持仓市值(按中间价),按年化发奖励,每天发一次,没有门槛。年化 5% 是 2026-12-09 00:00 UTC
 * 起的(官方更新日志;之前 3.25%),官方说这个数会变。哪些市场开了,看 gamma 市场行的
 * holdingRewardsEnabled(行情快照存进 market_latest.holding_rewards)。
 */
export const HOLDING_REWARD_RATE = 0.05;
/** 上面这个年化从哪天起(UTC)。 */
export const HOLDING_REWARD_RATE_SINCE = "2026-12-09";

/**
 * 每股花 cost 买进、按中间价 mid 拿着,一年的持仓奖励占买进花的钱多少(年化,单利)。中间价
 * 会变,这里按现在的算。读不出来是 null。
 */
export function holdingRewardApr(mid: number, cost: number): number | null {
  if (!(mid > 0) || !(cost > 0)) return null;
  return (HOLDING_REWARD_RATE * mid) / cost;
}

/**
 * 一股买进又卖掉一来一回的成本(价差加两边的吃单手续费,美元),按中间价 mid 拿着,要拿多少
 * 天持仓奖励才抵得掉。
 */
export function rewardPaybackDays(
  roundTrip: number,
  mid: number,
): number | null {
  if (!(roundTrip >= 0) || !(mid > 0)) return null;
  return roundTrip / ((HOLDING_REWARD_RATE * mid) / 365);
}

/** 开了持仓奖励的市场的一边:按卖一买进、按买一卖出。 */
export interface RewardSide {
  /** 这一边的中间价(展示价)。 */
  mid: number;
  /** 买进价(这一边的卖一)、卖出价(这一边的买一)。 */
  buy: number;
  sell: number;
  /** 买进、卖出各一股的吃单手续费合计;null = 费率读不懂。 */
  fees: number | null;
  /** 按买进价买、按中间价拿着的奖励年化;fees 是 null 时按不收费算。 */
  apr: number | null;
  /** 一来一回的成本要拿多少天奖励才抵掉;fees 是 null 时是 null。 */
  payback: number | null;
}

export type RewardQuoteInput = Pick<
  TailInput,
  "price" | "price1" | "bid" | "ask" | "feesEnabled" | "feeRate" | "feeExponent"
>;

const cents4 = (v: number): number => Math.round(v * 10_000) / 10_000;

/**
 * 两边各自的奖励读数。第一个结果按它的卖一买、买一卖;第二个结果按 1 − 买一买、1 − 卖一卖。
 * 买一、卖一缺一个,或者中间价读不出来,那一边是 null。
 */
export function rewardSides(
  r: RewardQuoteInput,
): [RewardSide | null, RewardSide | null] {
  const side = (
    mid: number | null,
    buy: number | null,
    sell: number | null,
  ): RewardSide | null => {
    if (mid == null || buy == null || sell == null) return null;
    if (!(mid > 0) || !(buy > 0) || buy > 1 || sell < 0 || sell > buy) {
      return null;
    }
    const fb = feePerShare(buy, r);
    const fs = feePerShare(sell, r);
    const fees = fb == null || fs == null ? null : fb + fs;
    return {
      mid,
      buy,
      sell,
      fees,
      apr: holdingRewardApr(mid, buy + (fb ?? 0)),
      payback: fees == null ? null : rewardPaybackDays(buy - sell + fees, mid),
    };
  };
  const { price, price1, bid, ask } = r;
  return [
    side(price, ask, bid),
    side(
      price1 ?? (price == null ? null : cents4(1 - price)),
      bid == null ? null : cents4(1 - bid),
      ask == null ? null : cents4(1 - ask),
    ),
  ];
}

// ---------------------------------------------------------------- 加总偏离

/** 一整套 Yes 的几种加总(1 = $1),来自 neg_risk_sum 的一行。 */
export interface SumQuotes {
  ask: number | null;
  bid: number | null;
  /** 按卖一买齐、按买一卖齐各要付的吃单手续费合计;null = 有结果的费率读不懂。 */
  feeAsk: number | null;
  feeBid: number | null;
}

export interface SumEdges {
  /** 买齐:$1 − 卖一加总(正的才有偏离)。 */
  buy: number | null;
  /** 卖齐:买一加总 − $1。 */
  sell: number | null;
  /** 再扣掉手续费。 */
  buyNet: number | null;
  sellNet: number | null;
  /** 两边扣费以后大的那一个;都算不出是 null。表默认按它排。 */
  best: number | null;
}

export function sumEdges(s: SumQuotes): SumEdges {
  const buy = s.ask == null ? null : 1 - s.ask;
  const sell = s.bid == null ? null : s.bid - 1;
  const buyNet = buy == null || s.feeAsk == null ? null : buy - s.feeAsk;
  const sellNet = sell == null || s.feeBid == null ? null : sell - s.feeBid;
  const best =
    buyNet == null
      ? sellNet
      : sellNet == null
        ? buyNet
        : Math.max(buyNet, sellNet);
  return { buy, sell, buyNet, sellNet, best };
}

// ---------------------------------------------------------------- 接口的形状

/** 结算进度(和 /calendar 同一套:本站查的优先,没有就看 gamma 给的)。 */
export interface TailSettle {
  phase: SettlingPhase;
  /** 那份提议说哪个结果赢(0 / 1),或者各半;不知道是 null。 */
  verdict: 0 | 1 | "split" | null;
  source: "resolutions" | "gamma";
}

/** 领先那一边的盘口,本站那条循环读的。 */
export interface TailBook {
  /** 读的时刻。 */
  at: number;
  /** 最优的卖价;null = 那一边没有人挂卖单。 */
  ask: number | null;
  /** 最优卖价上挂着的钱(美元)。 */
  askUsd: number | null;
  /** 最优卖价往上 TAIL_DEPTH_CENTS 美分以内挂着的钱(美元)。 */
  depthUsd: number | null;
}

export interface TailRow extends TailEntry {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  /** 领先那个结果的名字。 */
  outcome: string | null;
  endTs: number;
  negRisk: boolean;
  vol24: number | null;
  liq: number | null;
  settle: TailSettle | null;
  /** 没读过、读数太旧、或者读的不是现在领先的那一边:null。 */
  book: TailBook | null;
  /** 开没开持仓奖励;null = 行情快照看不出来。 */
  holdingRewards: boolean | null;
  /** 开了持仓奖励:按买进价买、按领先一边的展示价拿着的奖励年化;没开或看不出来是 null。 */
  reward: number | null;
}

/** 开了持仓奖励的市场(行情快照最近一轮里的)。 */
export interface RewardRow {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的展示价。 */
  price: number | null;
  /** 第一个结果的买一、卖一。 */
  bid: number | null;
  ask: number | null;
  /** 两个结果各自的奖励读数(rewardSides)。 */
  sides: [RewardSide | null, RewardSide | null];
  endTs: number | null;
  negRisk: boolean;
  vol24: number | null;
  liq: number | null;
}

export interface SumRow {
  eventSlug: string;
  /** 事件里的哪一组互斥结果(gamma 的 negRiskMarketID,没有是 '');一个事件通常只有一组。 */
  grp: string;
  title: string;
  category: string | null;
  subcategory: string | null;
  /** 加进来的结果(没结束、开着的)有几个。 */
  markets: number;
  /** 其中买一卖一都有、在收单的几个。 */
  quoted: number;
  /** 还没开放的占位选项有几个(不加进来)。 */
  inactive: number;
  /** 事件允许以后再加选项(「其他」的含义会跟着变)。 */
  augmented: boolean;
  /** 展示价加总;有结果没有展示价是 null。 */
  mid: number | null;
  ask: number | null;
  bid: number | null;
  feeAsk: number | null;
  feeBid: number | null;
  /** 领先的结果和它的展示价。 */
  lead: { label: string; price: number } | null;
  vol24: number | null;
  /** 事件的未平仓量(gamma 给的,整个事件一个数)。 */
  oi: number | null;
  endTs: number | null;
  readAt: number;
}

export interface YieldBoard {
  nowSec: number;
  /** 行情快照最新一轮的时刻;一行都没有是 null。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  /** 尾盘市场,年化从高到低(算不出的在后面)。 */
  tail: TailRow[];
  /** 领先一边到了 90¢、却没有卖一报价的市场有几个(不列)。 */
  tailNoQuote: number;
  /** 负风险事件的加总,按扣费后的偏离从大到小。 */
  sums: SumRow[];
  /** 开了持仓奖励的市场,按 24h 成交从大到小。 */
  rewards: RewardRow[];
  /** 最近一轮快照里有没有一行看得出开没开奖励(false = 字段还没读到,或者 gamma 不给了)。 */
  rewardKnown: boolean;
  /** 持仓奖励的年化和它从哪天起(页面照写,不用自己记)。 */
  rewardRate: { rate: number; since: string };
  /** 阶梯倒挂(T35):30 分钟内读到的阈值阶梯里有倒挂的;读表出错是 null。 */
  ladders: LadderInversionBoard | null;
  /** 那条循环最近一轮跑成的时刻;null = 还没跑成过。 */
  passAt: number | null;
  /** 跑成过,但已经超过 40 分钟没再跑成。 */
  passStale: boolean;
}
