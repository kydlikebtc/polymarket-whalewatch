import type { ReplayMarker } from "./marketReplay";
import type { OrderRule } from "./orders/feedOrders";
import type { ReplayOverlay, TiltPoint } from "./replayOverlay";

// 市场卡 K 线(图表化 V8,2026-11-13)的常量、类型和几条读法。浏览器和服务端共用,不碰数据库;
// 读表在 ./marketKline.ts。

export const KLINE_INTERVALS = ["5m", "1h", "1d"] as const;
export type KlineInterval = (typeof KLINE_INTERVALS)[number];
export const KLINE_DEFAULT_INTERVAL: KlineInterval = "1h";

export const KLINE_STEP_SEC: Record<KlineInterval, number> = {
  "5m": 300,
  "1h": 3600,
  "1d": 86_400,
};
/** 一次给几根:5 分钟线近 12 小时,小时线近 7 天,日线近 90 天。 */
export const KLINE_BARS: Record<KlineInterval, number> = {
  "5m": 144,
  "1h": 168,
  "1d": 90,
};
/** K 线上最多标几条本站告警(最新的)。 */
export const KLINE_MARK_CAP = 300;
/** 一根读满是几次 5 分钟快照。 */
export const KLINE_FULL_READINGS: Record<KlineInterval, number> = {
  "5m": 1,
  "1h": 12,
  "1d": 288,
};
/** 一根的快照不到读满的这么多,这一根的开高低收就靠不住,画浅。 */
export const KLINE_PARTIAL_BELOW = 0.5;
/**
 * 大单流向的三档门槛(series_flow_1h 的 1–3 档的下沿):选「≥ $10k」就是 2、3 两档相加。
 */
export const KLINE_FLOW_TIERS = [2_000, 10_000, 50_000] as const;
export const KLINE_DEFAULT_TIER = 1;

/** 一档里的主动成交(整美元):流入 = 买第一个结果 + 卖第二个,流出 = 卖第一个 + 买第二个。 */
export interface KlineTierFlow {
  in: number;
  out: number;
  /** 笔数。 */
  n: number;
}

/** 一根里的大单流向。 */
export interface KlineFlow {
  /** 读全了的整点小时。 */
  whole: number;
  /** 有读数的小时(读全的加上还在读的,比如现在这一小时)。 */
  read: number;
  /** 这一根里本该能读到的小时:市场进字典、本站开始记大单流向之后,到这一根结束或现在。 */
  span: number;
  /** 三档,和 KLINE_FLOW_TIERS 一一对应:$2k–10k、$10k–50k、≥ $50k。 */
  tiers: KlineTierFlow[];
}

/** UMA 结算走到的那一步(lib/resolutions.ts 的四个阶段)。 */
export type KlineUmaPhase = "proposed" | "challenged" | "disputed" | "resolved";
export const KLINE_UMA_PHASES: readonly KlineUmaPhase[] = [
  "proposed",
  "challenged",
  "disputed",
  "resolved",
];

/** 一次 UMA 结算进度变化:ts 是本站查到的那一轮,不是链上的时刻。 */
export interface KlineUma {
  ts: number;
  phase: KlineUmaPhase;
  /** 提议(或结算)的是哪一边:0、1、五五开;不知道是 null。 */
  verdict: 0 | 1 | "split" | null;
}

/** 一根 K 线。价格是第一个结果的,0–1;没读到是 null,不是 0。 */
export interface KlineBar {
  /** 这一根的起点(unix 秒;日线是 UTC 0 点)。 */
  ts: number;
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  /** 这一根里的成交(美元):累计成交和前一根相减;前一根没拍到是 null。 */
  vol: number | null;
  /** 这一根有几次 5 分钟快照。 */
  n: number;
  /** 大单流向;5 分钟线、本该读到的小时一个都没有、一个都没读到,是 null。 */
  flow: KlineFlow | null;
}

export interface MarketKline {
  /** 小写。 */
  conditionId: string;
  /** none = 这个市场没进过行情快照(成交最大的 1,000 个),没有 K 线。 */
  status: "ok" | "none";
  interval: KlineInterval;
  outcome0: string | null;
  outcome1: string | null;
  negRisk: boolean;
  /** 还在行情快照里(最近两轮见过)。不在了,K 线停在最后一次见到它的那一刻。 */
  live: boolean;
  /** 最后一次快照的时刻(5 分钟一格的起点);一次都没有是 null。 */
  asOf: number | null;
  /** 第一根的起点、最后一根的终点;bars 从 from 起一根挨一根,没读到的那几根 n = 0。 */
  from: number;
  to: number;
  step: number;
  /** 最后一根还没走完(它的数是到 asOf 为止的)。 */
  running: boolean;
  bars: KlineBar[];
  /** 这个市场的未平仓量(美元),每小时一个读数(日线一天取最后一个),按时刻升序。 */
  oi: { t: number; v: number }[];
  /** 本站从哪个整点开始记大单流向;没有是 null。 */
  flowSince: number | null;
  /**
   * 本站在这个市场上发的告警(大单、聪明钱、共识、同批新钱包)和拆单累计过档(type
   * "accum"),落在 [from, to) 里的,按时刻升序;价格已经换到第一个结果那一侧(另一侧按
   * 1 − p,mappedFromOtherSide)。
   */
  marks: ReplayMarker[];
  /** 超过 KLINE_MARK_CAP 条,只标了最新的那些。 */
  marksCapped: boolean;
  /** 本站看到的 UMA 结算进度变化(只跟踪持仓榜前列的市场),落在 [from, to) 里的,升序。 */
  uma: KlineUma[];
  /**
   * 复盘的三条叠层(分歧轨迹、聪明钱持仓、每天一读的未平仓量),和价格曲线那边是同一份
   * (lib/replayOverlay.ts),窗口是 [from, to];分歧轨迹每 5 分钟一行,只带时刻和占比。
   * 读失败是 null。
   */
  overlay:
    | (Pick<
        ReplayOverlay,
        "rules" | "tiltUnsupported" | "holdings" | "oi" | "oiNegRisk"
      > & { tilt: Pick<TiltPoint, "ts" | "share">[] })
    | null;
  /** 这个市场第一次进行情快照的时刻。 */
  firstSeen: number | null;
  /**
   * 按合单画(markers=order,拆单聚合 S19)时才有:合单怎么归并(间隔读合单引擎的配置),页面的
   * 口径标签用。逐笔画法不带,响应和改动之前逐字节相同。
   */
  orderRule?: OrderRule;
}

/** 选了第 tier 档(≥ KLINE_FLOW_TIERS[tier])时这一根的流入、流出、净流入、笔数。 */
export function flowAtTier(
  f: KlineFlow,
  tier: number,
): { in: number; out: number; net: number; n: number } {
  let inUsd = 0;
  let outUsd = 0;
  let n = 0;
  f.tiers.forEach((x, k) => {
    if (k < tier) return;
    inUsd += x.in;
    outUsd += x.out;
    n += x.n;
  });
  return { in: inUsd, out: outUsd, net: inUsd - outUsd, n };
}

/** 大单流向是下限:有本该读到却没读全的小时。 */
export const flowLower = (f: KlineFlow): boolean => f.whole < f.span;

/** 这一根画浅:还没走完,或者快照不到一半。 */
export function barPartial(
  b: KlineBar,
  interval: KlineInterval,
  running: boolean,
): boolean {
  if (running) return true;
  return b.n > 0 && b.n < KLINE_FULL_READINGS[interval] * KLINE_PARTIAL_BELOW;
}

export function parseKlineInterval(v: string | null): KlineInterval | null {
  return (KLINE_INTERVALS as readonly string[]).includes(v ?? "")
    ? (v as KlineInterval)
    : null;
}
