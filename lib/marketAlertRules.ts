import { surgeRankable, surgeRatio } from "./boardLists";
import { categoryListed } from "./categoryTaxonomy";
import { OI_MIN_CHANGE_USD } from "./oiRules";
import { SURGE_MIN_VOL24_USD } from "./overviewRules";

// 个人规则里的三类行情提醒(Coinglass 方向第四期 G27,2026-11-11):价格穿过一条线、
// 1 小时变动超过 N 个百分点、成交放量。和别的个人规则不一样,它们不是全站先出一条事件
// 再按规则筛:门槛是每条规则自己填的,所以每 5 分钟一轮行情快照之后,按每条规则自己算
// (lib/marketAlerts.ts)。这里是不带依赖的口径和纯函数,规则校验、引擎和编辑器用同一份。
//
// 读数和首页、总表同一份:market_latest 里这一轮的行(gamma 按 24h 成交排的前 1,000),
// 规则点名、又不在前 1,000 里的市场按 id 补查。「1 小时变动」是 gamma 给的第一个结果
// 价格的 1 小时差(总表的 1h 列),「放量」是 24h 成交 ÷ 7 日日均(首页放量榜的倍数,
// 成交不到 $10k 的、上线不满 7 天的不算)。
//
// 第四类「未平仓量变化」(G28,2026-11-12):一个市场的未平仓量和 1、4 或 24 小时前比,变动
// 超过 N%。读数是逐小时那条循环(lib/seriesOi.ts)给成交前 500 名读的,和总表的未平仓量
// 1h / 4h / 24h 列同一个算法:最新读数比读数所在的小时往回数 N 个小时那根小时线上的读数。
// 负风险市场的读数跟着价格动、短周期盘不读,都不看;变动不到 OI_ALERT_MIN_CHANGE_USD 的
// 不算(小市场几千美元的进出就能变几十个百分点)。规则点名的市场不在前 500 里就读不到:
// gamma 的市场行不带未平仓量,补查补不了它,也就不为它补查。
//
// 只是行情读数:不进告警、战绩、评分、信号总线,频道路由也不收。

export const MARKET_ALERT_KINDS = [
  "price_cross",
  "price_move",
  "volume_surge",
  "oi_change",
] as const;
export type MarketAlertKind = (typeof MARKET_ALERT_KINDS)[number];

export const isMarketAlertKind = (k: string): k is MarketAlertKind =>
  (MARKET_ALERT_KINDS as readonly string[]).includes(k);

/** 价格穿越:涨破、跌破、两边都推。1 小时异动:涨、跌、两边都推。 */
export const ALERT_DIRECTIONS = ["up", "down", "either"] as const;
export type AlertDirection = (typeof ALERT_DIRECTIONS)[number];

/**
 * 不点名市场的规则扫整张总表时,只看 24h 成交够这个数的市场(和首页放量榜同一条线),
 * 5 分钟 / 15 分钟这类短周期盘不看:几分钟就翻一次,1 小时的变化对它们没有意义。
 */
export const MARKET_ALERT_MIN_VOL24_USD = SURGE_MIN_VOL24_USD;
/** 同一条规则、同一个市场推过之后,这么久之内不再推:价格在线附近来回、变动在门槛附近抖。 */
export const MARKET_ALERT_COOLDOWN_SEC = 3600;
/** 一条消息最多列几个市场;多的写「另有 N 个」。 */
export const MARKET_ALERT_LIST_MAX = 10;
/** 每一轮最多按 id 补查几个不在前 1,000 里的市场(gamma 一次问 20 个,最多五次)。 */
export const MARKET_ALERT_LOOKUPS_PER_ROUND = 100;
/** 补查的时间上限:到了就不再问,没问到的这一轮算读不到。 */
export const MARKET_ALERT_LOOKUP_BUDGET_MS = 20_000;
/** 补查回来的读数留多久。 */
export const MARKET_ALERT_QUOTE_KEEP_SEC = 86_400;
/** 状态多久没再读到这个市场就删(下架了、结算了、掉出前 1,000)。 */
export const MARKET_ALERT_STATE_KEEP_SEC = 7 * 86_400;

/** 价格穿越的线(美分),1 小时异动的门槛(个百分点),放量的倍数:上下限和默认值。 */
export const CROSS_CENTS_MIN = 0.5;
export const CROSS_CENTS_MAX = 99.5;
export const MOVE_PP_MIN = 1;
export const MOVE_PP_MAX = 50;
export const MOVE_PP_DEFAULT = 10;
export const SURGE_X_MIN = 1.5;
export const SURGE_X_MAX = 7;
export const SURGE_X_DEFAULT = 3;

/** 未平仓量和多久以前比(小时):总表的未平仓量 1h / 4h / 24h 三列。 */
export const OI_ALERT_HOURS = [1, 4, 24] as const;
export type OiAlertHours = (typeof OI_ALERT_HOURS)[number];
export const OI_HOURS_DEFAULT: OiAlertHours = 24;
/** 未平仓量变动的门槛(%):上下限和默认值。减少最多也就 100%。 */
export const OI_PCT_MIN = 5;
export const OI_PCT_MAX = 100;
export const OI_PCT_DEFAULT = 20;
/**
 * 增减的绝对值不到这么多,百分比再大也不算:和市场脉搏未平仓量榜「涨得最多」的入榜门槛
 * 同一个数。$5k → $8k 是 +60%,但只是几笔小单。
 */
export const OI_ALERT_MIN_CHANGE_USD = OI_MIN_CHANGE_USD;

/** 一个市场在这一轮里的读数。null = 上游没给,不是 0。 */
export interface AlertReading {
  conditionId: string;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  outcome0: string | null;
  outcome1: string | null;
  category: string | null;
  /** 两个结果的价格,0–1。 */
  price: number | null;
  price1: number | null;
  /** 第一个结果价格的 1 小时差(价格差,0.05 = 5 个百分点)。 */
  ch1h: number | null;
  vol24: number | null;
  vol1w: number | null;
  volTotal: number | null;
  shortWindow: boolean;
  /** 在前 1,000 里的名次;按 id 补查来的是 null。 */
  rank: number | null;
  /**
   * 未平仓量:逐小时那条循环最新的读数(美元)和读到它的时刻。只有读数新鲜的二元市场有
   * (成交前 500 名);负风险市场、短周期盘、按 id 补查来的都是 null。
   */
  oi: number | null;
  oiAt: number | null;
  /** 和 OI_ALERT_HOURS 同序:读数所在的小时往回数 1、4、24 个小时那根小时线上的读数;没有是 null。 */
  oiRefs: readonly (number | null)[];
}

/** 规则里和行情提醒有关的那几项。 */
export interface MarketAlertParams {
  kinds: readonly string[];
  conditionId?: string | null;
  categories: readonly string[];
  minUsd: number;
  crossCents: number | null;
  crossOutcome: number;
  crossDirection: AlertDirection;
  movePp: number;
  moveDirection: AlertDirection;
  surgeRatio: number;
  oiHours: OiAlertHours;
  oiPct: number;
  oiDirection: AlertDirection;
}

/** 浮点误差:0.6 × 100 = 60.00000000000001,不该让「≥ 60¢」差一点不成立。 */
const EPS = 1e-9;

/** 价格穿越:这一边的价格在不在线上(≥ 线)。读不到是 null。 */
export function crossAbove(
  r: AlertReading,
  outcome: number,
  cents: number,
): boolean | null {
  const p = outcome === 1 ? r.price1 : r.price;
  return p == null ? null : p * 100 >= cents - EPS;
}

/** 1 小时变动,个百分点,带正负;读不到是 null。 */
export const movePpOf = (r: AlertReading): number | null =>
  r.ch1h == null ? null : r.ch1h * 100;

/** 1 小时异动够不够门槛,按方向看。读不到是 null。 */
export function moveHit(
  r: AlertReading,
  pp: number,
  dir: AlertDirection,
): boolean | null {
  const v = movePpOf(r);
  if (v == null) return null;
  if (dir === "up") return v >= pp - EPS;
  if (dir === "down") return v <= -pp + EPS;
  return Math.abs(v) >= pp - EPS;
}

/** 放量的倍数;首页放量榜不排的(24h 成交不到 $10k、上线不满 7 天)是 null。 */
export function surgeOf(r: AlertReading): number | null {
  if (!surgeRankable(r)) return null;
  return surgeRatio(r);
}

/** 放量够不够倍数。读不到是 null。 */
export function surgeHit(r: AlertReading, ratio: number): boolean | null {
  const v = surgeOf(r);
  return v == null ? null : v >= ratio - EPS;
}

/** 未平仓量这一段的变化:最新读数、拿来比的读数、增减(美元)和百分比(20 = +20%)。 */
export interface OiChangeReading {
  now: number;
  ref: number;
  delta: number;
  pct: number;
}

/** 未平仓量和 hours 小时前比;最新读数或那根小时线没读数(或是 0)是 null。 */
export function oiChangeOf(
  r: AlertReading,
  hours: OiAlertHours,
): OiChangeReading | null {
  const i = OI_ALERT_HOURS.indexOf(hours);
  const ref = i < 0 ? null : (r.oiRefs[i] ?? null);
  if (r.oi == null || ref == null || !(ref > 0)) return null;
  const delta = r.oi - ref;
  return { now: r.oi, ref, delta, pct: (delta / ref) * 100 };
}

/**
 * 未平仓量变化够不够门槛,按方向看。增减不到 OI_ALERT_MIN_CHANGE_USD 的算不够(读到了,
 * 只是不够)。读不到是 null。
 */
export function oiHit(
  r: AlertReading,
  hours: OiAlertHours,
  pct: number,
  dir: AlertDirection,
): boolean | null {
  const c = oiChangeOf(r, hours);
  if (!c) return null;
  if (Math.abs(c.delta) < OI_ALERT_MIN_CHANGE_USD) return false;
  if (dir === "up") return c.pct >= pct - EPS;
  if (dir === "down") return c.pct <= -pct + EPS;
  return Math.abs(c.pct) >= pct - EPS;
}

/**
 * 规则的品类和最低金额(行情提醒按这个市场的 24h 成交算)过不过。没有品类、没有 24h
 * 成交的读数碰到对应的门槛就不过,和别的个人规则同一个口径。
 */
export function passesFilters(r: AlertReading, p: MarketAlertParams): boolean {
  if (p.categories.length && !categoryListed(p.categories, r.category)) {
    return false;
  }
  if (p.minUsd > 0 && (r.vol24 == null || r.vol24 < p.minUsd)) return false;
  return true;
}

/** 不点名市场的规则扫哪些市场:前 1,000 里不是短周期盘、24h 成交够 $10k 的,再过规则的筛选。 */
export function inAnyMarketPool(
  r: AlertReading,
  p: MarketAlertParams,
): boolean {
  return (
    r.rank != null &&
    !r.shortWindow &&
    r.vol24 != null &&
    r.vol24 >= MARKET_ALERT_MIN_VOL24_USD &&
    passesFilters(r, p)
  );
}

/** 一条规则在一个市场、一类提醒上记着的状态。 */
export interface AlertState {
  /** 价格穿越:价格在线上;另外几类:够门槛。 */
  on: boolean;
  /** 上一次推的那一轮;没推过是 null。 */
  firedAt: number | null;
  /** 上一次的读数(价格穿越是那一边的价格,¢;1 小时异动是个百分点;放量是倍数;未平仓量是 %)。 */
  value: number | null;
  /** 上一次读到的那一轮。 */
  at: number;
}

/** 这一轮推不推:涨破 / 跌破(价格穿越),「够了」(另外几类)。 */
export type AlertFire = "up" | "down" | "on";

/**
 * 一步:上一轮的状态 + 这一轮的读数 → 推不推、新的状态。
 *
 *   - priming:规则刚存(或刚改、刚恢复)之后的第一轮,只记下现在的样子,不推。改规则
 *     之后只看新的变化,和别的个人规则「修改规则后只接收新事件」同一个口径。
 *   - 价格穿越要有上一轮才知道穿没穿:第一次读到这个市场只记状态。另外两类没有状态
 *     当作「不够」:一个市场头一回进到扫的范围里就已经够了,推一次。
 *   - 翻转了但离上一次推不到 MARKET_ALERT_COOLDOWN_SEC:状态照样记,不推。
 */
export function stepAlert(o: {
  kind: MarketAlertKind;
  prev: AlertState | undefined;
  on: boolean;
  value: number | null;
  round: number;
  crossDirection: AlertDirection;
  priming: boolean;
}): { fire: AlertFire | null; next: AlertState } {
  const { prev, on, round } = o;
  let fire: AlertFire | null = null;
  if (!o.priming) {
    if (o.kind === "price_cross") {
      if (prev && prev.on !== on) {
        const d = on ? "up" : "down";
        if (o.crossDirection === "either" || o.crossDirection === d) fire = d;
      }
    } else if (on && !prev?.on) {
      fire = "on";
    }
    if (
      fire &&
      prev?.firedAt != null &&
      round - prev.firedAt < MARKET_ALERT_COOLDOWN_SEC
    ) {
      fire = null;
    }
  }
  return {
    fire,
    next: {
      on,
      firedAt: fire ? round : (prev?.firedAt ?? null),
      value: o.value,
      at: round,
    },
  };
}

/**
 * 这一行状态还要不要留着。价格穿越的状态一直留(下一次穿要拿它比);另外几类不够门槛、
 * 也过了冷却的,和没有这一行是一回事,删掉,扫整张总表的规则才不会攒下上千行。
 */
export function keepState(
  kind: MarketAlertKind,
  s: AlertState,
  round: number,
): boolean {
  if (round - s.at > MARKET_ALERT_STATE_KEEP_SEC) return false;
  if (kind === "price_cross" || s.on) return true;
  return s.firedAt != null && round - s.firedAt < MARKET_ALERT_COOLDOWN_SEC;
}

/** 存规则时的检查:行情提醒的参数对不对。对的返回 null,不对返回给人看的一句话。 */
export function marketAlertProblem(
  p: MarketAlertParams & {
    wallet?: string | null;
    strategyIds: readonly number[];
  },
): string | null {
  const kinds = p.kinds.filter(isMarketAlertKind);
  if (!kinds.length) return null;
  if (p.wallet) return "行情提醒按市场算，不能同时填钱包地址";
  if (p.strategyIds.length) return "行情提醒按市场算，不能同时选策略";
  if (kinds.includes("price_cross")) {
    if (!p.conditionId || !/^0x[0-9a-fA-F]{64}$/.test(p.conditionId)) {
      return "价格穿越要填市场 ID（0x 开头的 64 位十六进制）";
    }
    if (p.crossCents == null) return "价格穿越要填价格线（¢）";
  }
  return null;
}
