import type { DB } from "../db";
import {
  ACCUM_EVAL_MIN_SAMPLE,
  ACCUM_EVAL_SIGNIFICANCE_SD,
  excessReading,
  type ExcessReading,
} from "./accumEval";
import { openingWasHeld } from "./opening";
import { ORDER_OUTCOME_RULES } from "./outcomes";
import { tallyHitRate, type HitRateReading, type Verdict } from "./replay";

// 全小单合单的战绩（拆单聚合 P15，规格 S17）：「合单校准」里的全小单战绩卡片。全小单合单没有
// alerts 行，战绩单独记在 order_outcomes（收单时记一行，结果回填循环补结算结果，./outcomes.ts），
// 不进逐笔和合单两种口径的战绩，也不进 /record 和推送里的战绩行。
//
// 一张合单一个样本：输赢按金额加权均价判（买入、卖出各按各的方向）；命中率的区间按市场数算。
// 再给一个市场预期：买入按均价、卖出按 1 − 均价算它该中的概率，和拆单累计评估（./accumEval.ts）
// 同一套超额算法。分出输赢的不到 minSample 张时不给命中率、市场预期和超额，写「样本不足」。
// 只读，不写任何表。

export interface SmallOnlyRecordRules {
  /** 分出输赢的不到这么多张，不给命中率、市场预期和超额。 */
  minSample: number;
  /** 超额的绝对值不少于这么多个标准差才算超出运气范围。 */
  significanceSd: number;
  /** 结算结果一轮最多查几个市场；没结算的市场隔多久再查。 */
  maxMarkets: number;
  recheckSec: number;
}

export const DEFAULT_SMALL_ONLY_RECORD_RULES: SmallOnlyRecordRules = {
  minSample: ACCUM_EVAL_MIN_SAMPLE,
  significanceSd: ACCUM_EVAL_SIGNIFICANCE_SD,
  maxMarkets: ORDER_OUTCOME_RULES.maxMarkets,
  recheckSec: ORDER_OUTCOME_RULES.recheckSec,
};

/** order_outcomes 的一行，连着合单。 */
export interface SmallOnlyRow {
  orderId: number;
  /** 小写。 */
  conditionId: string;
  outcomeIndex: number | null;
  side: "BUY" | "SELL";
  /** 金额加权均价。 */
  vwap: number | null;
  usd: number;
  closedAt: number | null;
  /**
   * 推送了：合单推送开着（正式模式）、触发时首发没压着，也就是全小单推送开着时触发的。看首发载荷里
   * 的 held（P14 起记下；更早的行没有这个键，按全小单推断成压着，那时全小单推送一直关着），不看
   * push_state：压着的根合单收单之后链上才进来锚点，首发会放出来，但那是 💰 的开口，不是全小单的
   * 推送。投递失败的也算（出口各有各的投递记录，这里只看推没推）。
   */
  pushed: boolean;
  resolved: boolean;
  resolutionPrice: number | null;
  /** 按均价判的输赢；没结算或平局是 null。 */
  won: boolean | null;
  /** 上一次查结算的时刻；从没查过是 null。 */
  checkedAt: number | null;
}

/** 一组合单的读数：全部，或者推送了的。 */
export interface SmallOnlyGroup {
  key: "all" | "pushed";
  /** 这一组的合单张数。 */
  orders: number;
  /** 已结算的（含平局）。 */
  settled: number;
  /** 还没结算的；其中回填循环还没查过的。 */
  waiting: number;
  unchecked: number;
  markets: number;
  usd: number;
  /** 命中率；分出输赢的不到 minSample 张时 rate、lo、hi 是 null。 */
  hit: HitRateReading;
  /** 和成交时的市场价格比；样本不足时只有 n、hits 和 verdict。 */
  excess: ExcessReading;
}

export interface SmallOnlyRecordReport {
  nowSec: number;
  /** 最早、最晚一张的收单时刻；没有是 null。 */
  firstTs: number | null;
  lastTs: number | null;
  /** 全部、推送了的（全小单推送开着时触发的）两组。 */
  groups: [SmallOnlyGroup, SmallOnlyGroup];
  rules: SmallOnlyRecordRules;
  elapsedMs: number | null;
  declarations: string[];
}

const resolutionOf = (r: SmallOnlyRow): number | null =>
  r.resolved && r.resolutionPrice != null && Number.isFinite(r.resolutionPrice)
    ? r.resolutionPrice
    : null;

/** 按市场价格这一张该中的概率：买入是均价，卖出是 1 − 均价；均价不在 (0, 1) 里是 null。 */
export function marketOdds(
  r: Pick<SmallOnlyRow, "side" | "vwap">,
): number | null {
  const p = r.vwap;
  if (p == null || !Number.isFinite(p) || p <= 0 || p >= 1) return null;
  return r.side === "SELL" ? 1 - p : p;
}

/** 卡片底部的口径说明，事先定好，不按结果改。 */
export function smallOnlyDeclarations(rules: SmallOnlyRecordRules): string[] {
  return [
    "只读 order_outcomes 和 orders，不调上游，不写任何表。一行是一张全小单合单：没有一笔单独过提醒门槛、合计过了门槛触发的根合单，收单时还是全小单；中途进来过门槛成交的合单不算（它有 alerts 行，战绩在逐笔和合单两种口径里）。归属以收单那一刻为准。推没推都算：全小单推送关着时它们只落库不发，影子运行时一样记；推送了的（合单推送和全小单推送都开着时触发的）单写一个数。",
    `结算结果由结果回填循环补（每 10 分钟一轮，一轮最多查 ${rules.maxMarkets} 个市场，没结算的市场隔 ${Math.round(rules.recheckSec / 3_600)} 小时再查）：市场在 gamma 上已关闭、没有 UMA 争议时，把这个结果的结算价写进来。这一版上线之前收单的全小单合单，第一次跑时按当时的标记补进来。`,
    "命中：按合单的金额加权均价判，买入的结算价高于均价算中、卖出的低于均价算中，和大额提醒的战绩同一个判法；结算价在 50¢ 附近，或者等于均价的算平局，不进分母。区间是按市场数算的 95% 区间。",
    `市场预期：买入按均价、卖出按 1 − 均价算这一张该中的概率，加起来是这批合单按成交时的市场价格该中几张；超额 = 实际中的张数 − 市场预期，绝对值不少于 ${rules.significanceSd} 个标准差才算超出运气范围。同一市场同一结果的合单结算一样，算一份。`,
    `分出输赢的不到 ${rules.minSample} 张时不给命中率、市场预期和超额，写「样本不足」。`,
    "单独记：不进逐笔和合单两种口径的战绩，不进 /record 和推送里的战绩行。只算已结算的：结算慢的市场（长期的政治、年底的事件）大多还没结算，读数偏向结算快的市场。",
  ];
}

/** 一组的读数。纯函数。 */
export function smallOnlyGroup(
  key: SmallOnlyGroup["key"],
  rows: readonly SmallOnlyRow[],
  rules: SmallOnlyRecordRules = DEFAULT_SMALL_ONLY_RECORD_RULES,
): SmallOnlyGroup {
  const settled = rows.filter((r) => resolutionOf(r) != null).length;
  const hit = tallyHitRate(
    rows.map((r) => ({
      conditionId: r.conditionId,
      verdict: (resolutionOf(r) == null ? "pending" : r.won) as Verdict,
    })),
  );
  return {
    key,
    orders: rows.length,
    settled,
    waiting: rows.length - settled,
    unchecked: rows.filter(
      (r) => resolutionOf(r) == null && r.checkedAt == null,
    ).length,
    markets: new Set(rows.map((r) => r.conditionId)).size,
    usd: rows.reduce((sum, r) => sum + r.usd, 0),
    hit:
      hit.n >= rules.minSample
        ? hit
        : { ...hit, rate: null, lo: null, hi: null },
    excess: excessReading(
      rows.map((r) => ({
        conditionId: r.conditionId,
        outcomeIndex: r.outcomeIndex ?? -1,
        priceAt: marketOdds(r),
        resolved: r.resolved,
        resolutionPrice: r.resolutionPrice,
        won: r.won,
      })),
      rules,
    ),
  };
}

export function buildSmallOnlyRecord(input: {
  rows: readonly SmallOnlyRow[];
  nowSec: number;
  elapsedMs?: number | null;
  rules?: SmallOnlyRecordRules;
}): SmallOnlyRecordReport {
  const rules = input.rules ?? DEFAULT_SMALL_ONLY_RECORD_RULES;
  const rows = input.rows;
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  for (const r of rows) {
    if (r.closedAt == null) continue;
    if (firstTs == null || r.closedAt < firstTs) firstTs = r.closedAt;
    if (lastTs == null || r.closedAt > lastTs) lastTs = r.closedAt;
  }
  return {
    nowSec: input.nowSec,
    firstTs,
    lastTs,
    groups: [
      smallOnlyGroup("all", rows, rules),
      smallOnlyGroup(
        "pushed",
        rows.filter((r) => r.pushed),
        rules,
      ),
    ],
    rules,
    elapsedMs: input.elapsedMs ?? null,
    declarations: smallOnlyDeclarations(rules),
  };
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * 读 order_outcomes 的全部行（一年几万行的量级），连着合单和它的首发；推没推看触发时首发压没压着
 * （./opening.ts 的 openingWasHeld，和延迟出口找开口的那张合单同一个判法）。
 */
export function readSmallOnlyRows(db: DB): SmallOnlyRow[] {
  const rows = db
    .prepare(
      `SELECT x.order_id, o.condition_id, o.outcome_index, o.side, o.vwap, o.usd, o.closed_at, o.mode,
              x.resolved, x.resolution_price, x.won, x.checked_at,
              e.payload AS open_payload, e.mode AS open_mode
         FROM order_outcomes x JOIN orders o ON o.id = x.order_id
         LEFT JOIN order_events e
           ON e.root_id = o.id AND e.kind IN ('open', 'flip') AND e.seq = 0
        ORDER BY x.order_id`,
    )
    .all() as {
    order_id: number;
    condition_id: string;
    outcome_index: number | null;
    side: string;
    vwap: number | null;
    usd: number;
    closed_at: number | null;
    mode: string;
    resolved: number;
    resolution_price: number | null;
    won: number | null;
    checked_at: number | null;
    open_payload: string | null;
    open_mode: string | null;
  }[];
  return rows.map((r) => ({
    orderId: r.order_id,
    conditionId: r.condition_id.toLowerCase(),
    outcomeIndex: r.outcome_index,
    side: r.side === "SELL" ? "SELL" : "BUY",
    vwap: num(r.vwap),
    usd: r.usd,
    closedAt: num(r.closed_at),
    pushed:
      r.mode === "live" &&
      r.open_payload != null &&
      !openingWasHeld(r.open_payload, r.open_mode ?? r.mode),
    resolved: r.resolved === 1,
    resolutionPrice: num(r.resolution_price),
    won: r.won == null ? null : r.won === 1,
    checkedAt: num(r.checked_at),
  }));
}

/** 管理接口用：读行、算报告、量用时。 */
export function loadSmallOnlyRecord(
  db: DB,
  nowSec: number,
): SmallOnlyRecordReport {
  const t0 = performance.now();
  const report = buildSmallOnlyRecord({ rows: readSmallOnlyRows(db), nowSec });
  report.elapsedMs = Math.round(performance.now() - t0);
  return report;
}
