// 涨跌模拟单(/updown)共享类型。设计:docs/plans/2026-10-13-updown-sim-design.md
import type { FeeSchedule } from "../fees";

export type Duration = "5m" | "15m";
export type Side = "up" | "down";
export type SecondStopPolicy = "keep" | "cancel";
export type Scenario =
  | "no_trigger"
  | "loser_stopped"
  | "winner_stopped"
  | "both_stopped";
export type MarketStatus = "upcoming" | "live" | "ended" | "settled" | "stuck";
export type CycleStatus = "armed" | "ended" | "settled" | "void";

/** 一个策略变体。code 一经发布即冻结(与 lib/strategyCodes 同一纪律)。 */
export interface Variant {
  code: string;
  stopPrice: number;
  policy: SecondStopPolicy;
  /** true = 主组;false = 次要对照组(默认折叠)。 */
  primary: boolean;
  /**
   * 这个变体自己的执行延迟(毫秒);不设就用设置里的 execDelayMs(默认 250)。2026-12-18 起加密
   * 盘吃单延迟降到 100 毫秒,加一个 100 毫秒的对照组并排看(Y3),主组不动。
   */
  execDelayMs?: number;
}

/** 概率价(0-1)与份额。 */
export interface BidLevel {
  price: number;
  size: number;
}

export interface FeeInfo {
  feesEnabled: boolean;
  schedule: FeeSchedule | null;
}

/** 止损触发(不等于成交)。 */
export interface Trigger {
  side: Side;
  tsMs: number;
}

/** 一笔止损成交。字段名与 updown_cycles.fills_json 一致(snake_case,直接落库)。 */
export interface Fill {
  side: Side;
  trigger_ts_ms: number;
  trigger_bid: number;
  exec_ts_ms: number;
  exec_bid: number | null;
  spread: number | null;
  depth_at_bid: number;
  shares_sold: number;
  avg_price: number;
  proceeds: number;
  /** null = 费率未知(feeSchedule 缺失),该轮进 fee_known=0。 */
  fee: number | null;
  /** (止损价 − 成交均价) × 成交股数。可为负:触发后延迟期内买盘反弹到止损价之上即价格改善,不 clamp。 */
  slippage_usd: number;
  levels: number;
  partial: boolean;
}
