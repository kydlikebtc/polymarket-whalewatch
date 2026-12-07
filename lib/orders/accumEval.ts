import { ACCUM_RULES, ACCUM_TIERS } from "../accumAlerts";
import { ACCUM_OUTCOME_RULES } from "../accumOutcomes";
import type { DB } from "../db";
import { returnPerDollar } from "./followReport";
import { tallyHitRate, type HitRateReading, type Verdict } from "./replay";

// 拆单累计的 30 天评估（拆单聚合 P7，规格 S9）：拆单累计的提醒上线以来，结算后命中了多少，
// 和提醒时的市场价格预期比有没有超额。结论决定阶段 4 的建仓层怎么并（S27：有超额才并进拆单
// 累计，否则只做展示）。
//
// 读 accum_alerts 的全部行（表里留 180 天，就是上线以来的全部）和结果回填循环补上的结算结果
// （lib/accumOutcomes.ts）。按规则版本和档位分组：样本数、已结算数、命中率（按买入均价判，和
// 大额提醒同一个判法）、按提醒时价格算的市场预期命中数、超额，以及按买入均价和按提醒时价格
// 两种入场的每 1 美元回报。只是评估：不改拆单累计的规则和推送，不进战绩和任何已发布的数字。

/** 分出输赢的样本不到这么多，不给命中率、市场预期、超额和回报。 */
export const ACCUM_EVAL_MIN_SAMPLE = 30;
/** 超额的绝对值不少于这么多个标准差，才算超出运气范围（和推送里战绩那一行同一条线）。 */
export const ACCUM_EVAL_SIGNIFICANCE_SD = 2;

/** accum_alerts 的一行，评估要用的几样。 */
export interface AccumEvalRow {
  id: number;
  /** 小写。 */
  conditionId: string;
  outcomeIndex: number;
  tierUsd: number;
  ruleVersion: number;
  /** 钱包在窗口里的买入均价。 */
  avgBuyPrice: number;
  /** 提醒时的价格：引擎那一轮窗口里这个结果最后一笔成交的价；取不到是 null。 */
  priceAt: number | null;
  createdAt: number;
  resolved: boolean;
  resolutionPrice: number | null;
  /** 按买入均价判的输赢；没结算或平局是 null。 */
  won: boolean | null;
  /** 上一次查结算的时刻；从没查过是 null。 */
  checkedAt: number | null;
}

export type ExcessVerdict =
  /** 一条分出输赢的都没有。 */
  | "none"
  /** 分出输赢的不到 minSample 条。 */
  | "insufficient"
  /** 超额的绝对值不少于 significanceSd 个标准差。 */
  | "beyond"
  /** 还在运气范围内。 */
  | "within";

/** 实际命中和按提醒时价格算的市场预期比。 */
export interface ExcessReading {
  /** 分出输赢的行（和命中率同一批）。 */
  n: number;
  hits: number;
  /** Σ 提醒时价格：按提醒时的市场价格，这批该中几条。样本不足是 null，下同。 */
  expected: number | null;
  /** expected ÷ n：市场预期的命中率。 */
  expectedRate: number | null;
  /** hits − expected。正的是比市场预期多中。 */
  excess: number | null;
  /** excess ÷ n。 */
  excessRate: number | null;
  /**
   * 市场价格准的前提下命中条数的标准差。同一市场同一结果的提醒结算一样，算一份：
   * √Σ k² · p̄(1 − p̄)（k 是这个结果上的条数，p̄ 是它们提醒时价格的平均）；每个结果只有
   * 一条时就是 √Σ p(1 − p)。
   */
  sd: number | null;
  /** excess ÷ sd。 */
  z: number | null;
  verdict: ExcessVerdict;
}

export interface AccumReturnReading {
  /** 参与平均的已结算行（含平局）。 */
  n: number;
  /** 每 1 美元的平均回报；分出输赢的不到 minSample 是 null。 */
  mean: number | null;
}

export interface AccumEvalGroup {
  ruleVersion: number;
  /** 档位（美元）；null 是这个版本的全部档。 */
  tierUsd: number | null;
  /** 样本数：这一组的提醒条数。 */
  rows: number;
  /** 其中已结算的。 */
  settled: number;
  /** 其中还没查过结算的（回填循环还没轮到）。 */
  unchecked: number;
  /** 落在几个市场。 */
  markets: number;
  /** 命中率；分出输赢的不到 minSample 时 rate、lo、hi 是 null。 */
  hit: HitRateReading;
  excess: ExcessReading;
  /** 按钱包的买入均价买入，每 1 美元的回报。 */
  retAvg: AccumReturnReading;
  /** 按提醒时的价格买入（看到推送马上跟的人），每 1 美元的回报。 */
  retAt: AccumReturnReading;
}

export interface AccumEvalRules {
  minSample: number;
  significanceSd: number;
  /** 当前规则版本的档位。 */
  tiers: readonly number[];
  /** 当前规则版本（ACCUM_RULES.version）；结论按这个版本的全部档下。 */
  currentVersion: number;
  /** accum_alerts 留多少天。 */
  keepDays: number;
  /** 结算结果一轮最多查几个市场。 */
  maxMarkets: number;
  /** 没结算的市场隔多久再查。 */
  recheckSec: number;
}

export const DEFAULT_ACCUM_EVAL_RULES: AccumEvalRules = {
  minSample: ACCUM_EVAL_MIN_SAMPLE,
  significanceSd: ACCUM_EVAL_SIGNIFICANCE_SD,
  tiers: ACCUM_TIERS,
  currentVersion: ACCUM_RULES.version,
  keepDays: ACCUM_RULES.keepDays,
  maxMarkets: ACCUM_OUTCOME_RULES.maxMarkets,
  recheckSec: ACCUM_OUTCOME_RULES.recheckSec,
};

export interface AccumEvalReport {
  nowSec: number;
  ledger: {
    /** accum_alerts 里的全部行。 */
    rows: number;
    /** 买入均价或提醒时价格不在 (0, 1) 里、没法评估的行（不进任何一组）。 */
    unpriced: number;
    /** 已结算的。 */
    settled: number;
    /** 落在几个市场。 */
    markets: number;
    /** 还没查过结算的（回填循环还没轮到；部署后几轮补齐）。 */
    unchecked: number;
    /** 最早、最晚一条的记录时刻；没有行是 null。 */
    firstTs: number | null;
    lastTs: number | null;
  };
  /** 有行的规则版本，加上当前版本，新的在前。 */
  versions: number[];
  /** 每个版本：各档从低到高，最后是全部档。 */
  groups: AccumEvalGroup[];
  rules: AccumEvalRules;
  elapsedMs: number | null;
  declarations: string[];
}

/** 价格能不能当买入价和市场预期用：在 (0, 1) 里。 */
const validPrice = (p: number | null): p is number =>
  p != null && Number.isFinite(p) && p > 0 && p < 1;

const evaluable = (r: AccumEvalRow): r is AccumEvalRow & { priceAt: number } =>
  validPrice(r.avgBuyPrice) && validPrice(r.priceAt);

const resolutionOf = (
  r: Pick<AccumEvalRow, "resolved" | "resolutionPrice">,
): number | null =>
  r.resolved && r.resolutionPrice != null && Number.isFinite(r.resolutionPrice)
    ? r.resolutionPrice
    : null;

/**
 * 超额读数用到的几样。priceAt 是按市场价格这一条该中的概率（拆单累计是提醒时的价格；全小单合单
 * 的战绩卡片 ./smallOnlyRecord.ts 也用它）。
 */
export type ExcessRow = Pick<
  AccumEvalRow,
  | "conditionId"
  | "outcomeIndex"
  | "priceAt"
  | "resolved"
  | "resolutionPrice"
  | "won"
>;

/** 一批行的超额读数。纯函数。 */
export function excessReading(
  rows: readonly ExcessRow[],
  rules: Pick<
    AccumEvalRules,
    "minSample" | "significanceSd"
  > = DEFAULT_ACCUM_EVAL_RULES,
): ExcessReading {
  const decided = rows.filter(
    (r): r is ExcessRow & { priceAt: number } =>
      resolutionOf(r) != null && r.won != null && validPrice(r.priceAt),
  );
  const n = decided.length;
  const hits = decided.filter((r) => r.won === true).length;
  const blank = {
    n,
    hits,
    expected: null,
    expectedRate: null,
    excess: null,
    excessRate: null,
    sd: null,
    z: null,
  };
  if (n === 0) return { ...blank, verdict: "none" };
  if (n < rules.minSample) return { ...blank, verdict: "insufficient" };
  let expected = 0;
  const clusters = new Map<string, { k: number; pSum: number }>();
  for (const r of decided) {
    expected += r.priceAt;
    const key = `${r.conditionId.toLowerCase()}:${r.outcomeIndex}`;
    const c = clusters.get(key) ?? { k: 0, pSum: 0 };
    c.k++;
    c.pSum += r.priceAt;
    clusters.set(key, c);
  }
  let variance = 0;
  for (const c of clusters.values()) {
    const p = c.pSum / c.k;
    variance += c.k * c.k * p * (1 - p);
  }
  const sd = Math.sqrt(variance);
  const excess = hits - expected;
  const z = sd > 0 ? excess / sd : null;
  return {
    n,
    hits,
    expected,
    expectedRate: expected / n,
    excess,
    excessRate: excess / n,
    sd,
    z,
    verdict:
      z != null && Math.abs(z) >= rules.significanceSd ? "beyond" : "within",
  };
}

function returnReading(
  rows: readonly AccumEvalRow[],
  pick: (r: AccumEvalRow) => number | null,
  enough: boolean,
): AccumReturnReading {
  let n = 0;
  let sum = 0;
  for (const r of rows) {
    const rp = resolutionOf(r);
    const entry = pick(r);
    if (rp == null || !validPrice(entry)) continue;
    n++;
    sum += returnPerDollar(entry, rp);
  }
  return { n, mean: enough && n > 0 ? sum / n : null };
}

/** 一组的读数。rows 只能是能评估的行（两个价格都在 (0, 1) 里）。纯函数。 */
export function accumEvalGroup(
  ruleVersion: number,
  tierUsd: number | null,
  rows: readonly AccumEvalRow[],
  rules: AccumEvalRules = DEFAULT_ACCUM_EVAL_RULES,
): AccumEvalGroup {
  const markets = new Set(rows.map((r) => r.conditionId.toLowerCase()));
  const hit = tallyHitRate(
    rows.map((r) => ({
      conditionId: r.conditionId,
      verdict: (resolutionOf(r) == null ? "pending" : r.won) as Verdict,
    })),
  );
  const enough = hit.n >= rules.minSample;
  return {
    ruleVersion,
    tierUsd,
    rows: rows.length,
    settled: rows.filter((r) => resolutionOf(r) != null).length,
    unchecked: rows.filter((r) => r.checkedAt == null).length,
    markets: markets.size,
    hit: enough ? hit : { ...hit, rate: null, lo: null, hi: null },
    excess: excessReading(rows, rules),
    retAvg: returnReading(rows, (r) => r.avgBuyPrice, enough),
    retAt: returnReading(rows, (r) => r.priceAt, enough),
  };
}

/** 卡片底部的口径说明，事先定好，不按结果改。 */
export function accumEvalDeclarations(rules: AccumEvalRules): string[] {
  const tiers = rules.tiers.map((t) => `$${Math.round(t / 1_000)}K`).join("、");
  return [
    `只读 accum_alerts 的全部行（表里留 ${rules.keepDays} 天，就是上线以来的全部）和结果回填循环补上的结算结果，不调上游，不写任何表。一行是引擎记下的一次过档：第一次过档、${ACCUM_RULES.rearmHours} 小时内升到更高一档、过了 ${ACCUM_RULES.rearmHours} 小时又攒够一档，各算一条；推没推都算（Telegram 的拆单累计默认关，一轮超过 ${ACCUM_RULES.pushCap} 条的合成一条汇总）。`,
    `结算结果由结果回填循环补（每 10 分钟一轮，一轮最多查 ${rules.maxMarkets} 个市场，没结算的市场隔 ${Math.round(rules.recheckSec / 3_600)} 小时再查）：市场在 gamma 上已关闭、没有 UMA 争议时，把这个结果的结算价写进来。上线以来的行都补，部署后几轮补齐；上游出错、一个市场都没读回来的那一轮不算查过，还没查过的在概况那一行单写。`,
    "命中：按钱包的买入均价判，结算价高于买入均价算中，低于算不中，和大额提醒的战绩同一个判法；结算价在 50¢ 附近，或者等于买入均价的算平局，不进分母。结算是 0 或 1 的市场，按哪个价判都一样。",
    "市场预期：每条提醒按提醒时的价格（引擎那一轮窗口里这个结果最后一笔成交的价）算它该中的概率，加起来就是这批提醒按市场价格该中几条；超额 = 实际中的条数 − 市场预期。只算分出输赢的行，和命中率同一批。",
    `超出运气范围：超额的绝对值不少于 ${rules.significanceSd} 个标准差。标准差按「市场价格是准的」算；同一市场同一结果的提醒结算一样，算一份（按条数加权），升档的提醒和几个钱包押同一个结果不会被当成几次独立的结果。区间是按市场数算的 95% 区间。`,
    "每 1 美元的回报 = 结算价 ÷ 买入价 − 1，不含手续费，平局也算进去。按买入均价是钱包自己的成本；按提醒时价格是看到推送马上跟的人大致的成本，真去买还要多付半个价差，偏乐观。",
    `按规则版本和档位分组：档位是这一条过的那一档（当前版本是 ${tiers}），全部档是这个版本的所有行。升档的提醒在它升到的那一档再算一条，所以同一次建仓可能出现在几档里，在全部档里也算几条；算标准差时它们是同一个结果，算一份。`,
    `分出输赢的不到 ${rules.minSample} 条时不给命中率、市场预期、超额和回报，写「样本不足」。`,
    "只算已结算的。结算慢的市场（长期的政治、年底的事件）大多还没结算，读数偏向结算快的市场。档位按留存成本算，引擎只看得到单笔 2,000 美元以上的成交，更小的卖出看不到，留存成本可能偏高；这影响哪些提醒过了档，不影响中没中。",
    `结论只看当前规则版本（第 ${rules.currentVersion} 版）的全部档：有没有超额、样本够不够。阶段 4 的建仓层按这个结论定：有超额才并进拆单累计，否则只做展示。这份评估不改拆单累计的规则和推送，不进战绩和任何已发布的数字。`,
  ];
}

export function buildAccumEvalReport(input: {
  rows: readonly AccumEvalRow[];
  nowSec: number;
  elapsedMs?: number | null;
  rules?: AccumEvalRules;
}): AccumEvalReport {
  const rules = input.rules ?? DEFAULT_ACCUM_EVAL_RULES;
  const all = input.rows;
  const ok = all.filter(evaluable);
  const markets = new Set(all.map((r) => r.conditionId.toLowerCase()));
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  for (const r of all) {
    if (firstTs == null || r.createdAt < firstTs) firstTs = r.createdAt;
    if (lastTs == null || r.createdAt > lastTs) lastTs = r.createdAt;
  }
  const versions = [
    ...new Set([rules.currentVersion, ...ok.map((r) => r.ruleVersion)]),
  ].sort((a, b) => b - a);
  const groups: AccumEvalGroup[] = [];
  for (const v of versions) {
    const mine = ok.filter((r) => r.ruleVersion === v);
    const tiers = [
      ...new Set([
        ...(v === rules.currentVersion ? rules.tiers : []),
        ...mine.map((r) => r.tierUsd),
      ]),
    ].sort((a, b) => a - b);
    for (const t of tiers) {
      groups.push(
        accumEvalGroup(
          v,
          t,
          mine.filter((r) => r.tierUsd === t),
          rules,
        ),
      );
    }
    groups.push(accumEvalGroup(v, null, mine, rules));
  }
  return {
    nowSec: input.nowSec,
    ledger: {
      rows: all.length,
      unpriced: all.length - ok.length,
      settled: all.filter((r) => resolutionOf(r) != null).length,
      markets: markets.size,
      unchecked: all.filter((r) => r.checkedAt == null).length,
      firstTs,
      lastTs,
    },
    versions,
    groups,
    rules,
    elapsedMs: input.elapsedMs ?? null,
    declarations: accumEvalDeclarations(rules),
  };
}

/** 当前规则版本的全部档（结论按它下）；报告里一定有这一组。 */
export function currentTotal(r: AccumEvalReport): AccumEvalGroup | null {
  return (
    r.groups.find(
      (g) => g.ruleVersion === r.rules.currentVersion && g.tierUsd == null,
    ) ?? null
  );
}

/**
 * 读一种来源全部行的查询（表不大，留 180 天），参数是来源。评估默认只读近 6 小时窗口的那一种：
 * 建仓层并进来的（source = 'build'，开关 buildAccum 打开后才有）不算进去，评估的结论正是要不要
 * 并进来的依据；它们另算一份，管理页卡片底下单写一句。
 */
export const ACCUM_EVAL_SQL = `SELECT id, condition_id, outcome_index, tier_usd, rule_version,
              avg_buy_price, price_at, created_at, resolved, resolution_price, won, checked_at
         FROM accum_alerts
        WHERE source = ?
        ORDER BY created_at, id`;

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** 拆单累计的两种来源：近 6 小时窗口（评估默认读它）和建仓层并进来的。 */
export type AccumSource = "window" | "build";

/** 读 accum_alerts 里一种来源的全部行。 */
export function readAccumEvalRows(
  db: DB,
  source: AccumSource = "window",
): AccumEvalRow[] {
  const rows = db.prepare(ACCUM_EVAL_SQL).all(source) as {
    id: number;
    condition_id: string;
    outcome_index: number;
    tier_usd: number;
    rule_version: number;
    avg_buy_price: number;
    price_at: number | null;
    created_at: number;
    resolved: number | null;
    resolution_price: number | null;
    won: number | null;
    checked_at: number | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    conditionId: r.condition_id.toLowerCase(),
    outcomeIndex: r.outcome_index,
    tierUsd: r.tier_usd,
    ruleVersion: r.rule_version,
    avgBuyPrice: r.avg_buy_price,
    priceAt: num(r.price_at),
    createdAt: r.created_at,
    resolved: r.resolved === 1,
    resolutionPrice: num(r.resolution_price),
    won: r.won == null ? null : r.won === 1,
    checkedAt: num(r.checked_at),
  }));
}

/** 管理接口用：读行、算报告、量用时。 */
export function loadAccumEvalReport(
  db: DB,
  nowSec: number,
  source: AccumSource = "window",
): AccumEvalReport {
  const t0 = performance.now();
  const report = buildAccumEvalReport({
    rows: readAccumEvalRows(db, source),
    nowSec,
  });
  report.elapsedMs = Math.round(performance.now() - t0);
  return report;
}
