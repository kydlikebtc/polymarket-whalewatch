import { MINUTE_ALERT_TYPES, readMinuteMarksSince } from "../alertOutcomes";
import type { DB } from "../db";
import { parseGammaTs } from "../gamma";
import { settleWon } from "../outcomeStats";
import { MINUTE_PICK_TOLERANCE_SEC } from "../priceHistory";
import { DURATION_SEC, parseSlug } from "../updown/slugs";
import { tallyHitRate, type HitRateReading, type Verdict } from "./replay";

// 可跟性离线报告（拆单聚合 P6，规格 S8）：晚 1、5、15 分钟跟，还剩多少。
//
// 读 alerts 里近 30 天买入的大额提醒（大额、聪明钱两类）和它们在 alert_outcomes 里回填好的
// 价格与结算结果，不调上游，不写任何表。每个延迟档按那一档的价格买入，给出命中率（结算价
// 高于买入价算中，和逐笔战绩同一个判法）、每 1 美元的平均回报（结算价 ÷ 买入价 − 1），
// 同一批行按鲸鱼成交价买入的同一组读数（两者之差就是晚跟的代价），以及回报保留率的分布
// （四组，低于 50% 的就是合单推送里会标「已跑远」的那种）。
//
// 1、5、15 分钟三档的价格是这个改动加的三列，只给加列之后的提醒回填（lib/alertOutcomes.ts）；
// 10 分钟、1 小时、24 小时三档用回填循环一直在存的价格。到那一刻市场已经停止交易的行，那一档
// 不算（跟不了）。报告是离线读数，不进推送，不改任何已发布的数字。

/** 读近多少天的提醒（按入库时间）。 */
export const FOLLOW_WINDOW_DAYS = 30;
/** 分出输赢的样本不到这么多，不给命中率和回报。 */
export const FOLLOW_MIN_SAMPLE = 30;
/** 保留率低于它，合单推送会标「已跑远」（规格的 staleRetention 默认值）。 */
export const FOLLOW_STALE_RETENTION = 0.5;

export type FollowTierKey =
  | "whale"
  | "1m"
  | "5m"
  | "10m"
  | "15m"
  | "1h"
  | "24h";
export type FollowMarkKey = Exclude<FollowTierKey, "whale">;

export interface FollowTierDef {
  key: FollowTierKey;
  /** 离鲸鱼成交多少秒买入；鲸鱼成交价那一档是 0。 */
  delaySec: number;
  /** 价格从哪来：鲸鱼成交价、一分钟标记（加列之后才有）、回填循环一直在存的标记。 */
  source: "whale" | "minute" | "mark";
}

/** 延迟档，按延迟从短到长。 */
export const FOLLOW_TIERS: readonly FollowTierDef[] = [
  { key: "whale", delaySec: 0, source: "whale" },
  { key: "1m", delaySec: 60, source: "minute" },
  { key: "5m", delaySec: 300, source: "minute" },
  { key: "10m", delaySec: 600, source: "mark" },
  { key: "15m", delaySec: 900, source: "minute" },
  { key: "1h", delaySec: 3_600, source: "mark" },
  { key: "24h", delaySec: 86_400, source: "mark" },
];

export type RetentionKey = "ge90" | "70to90" | "50to70" | "lt50";

/** 保留率分组（规格 S26 的四组）：下限含，上限不含。 */
export const RETENTION_GROUPS: readonly {
  key: RetentionKey;
  lo: number | null;
  hi: number | null;
}[] = [
  { key: "ge90", lo: 0.9, hi: null },
  { key: "70to90", lo: 0.7, hi: 0.9 },
  { key: "50to70", lo: 0.5, hi: 0.7 },
  { key: "lt50", lo: null, hi: 0.5 },
];

/** 一行提醒：鲸鱼成交价、各档的价格、结算结果。 */
export interface FollowRow {
  conditionId: string;
  /** 鲸鱼成交价。 */
  price: number;
  /** 入库时间，大额和聪明钱提醒记的就是成交时间（lib/seen.ts 的 recordAlert）。 */
  createdAt: number;
  marks: Record<FollowMarkKey, number | null>;
  resolved: boolean;
  resolutionPrice: number | null;
  /**
   * 市场停止交易的时刻（unix 秒），见 marketCloseTs；不知道是 null（不排除任何一档）。
   */
  closeTs?: number | null;
}

/**
 * 到 delaySec 那一刻，这个市场是不是已经停止交易了：收盘落在成交之后、那一刻或之前。
 * 收盘不晚于成交说明那个时刻不是真的收盘时间（endDate 写早了），不当收盘用。
 */
export function closedBy(row: FollowRow, delaySec: number): boolean {
  const close = row.closeTs;
  return (
    delaySec > 0 &&
    close != null &&
    close > row.createdAt &&
    close <= row.createdAt + delaySec
  );
}

/**
 * 市场停止交易的时刻（unix 秒），不知道是 null。5、15 分钟涨跌盘按 slug 里的窗口算（市场
 * 或事件的 slug，精确）；别的市场用本地缓存的 gamma endDate，但比赛盘不用：带 gameStartTime
 * 的市场 endDate 就是开赛时刻，比赛中还在交易。缓存的形状太旧（没有 gameStartTime 这个
 * 字段，v < 4）时分不出是不是比赛盘，也不用。
 */
export function marketCloseTs(input: {
  slug?: string | null;
  eventSlug?: string | null;
  meta?: {
    endDate: string | null;
    gameStartTime: string | null;
    v: number | null;
  } | null;
}): number | null {
  for (const s of [input.slug, input.eventSlug]) {
    const w = typeof s === "string" ? parseSlug(s) : null;
    if (w) return w.windowStart + DURATION_SEC[w.duration];
  }
  const m = input.meta;
  if (!m || m.v == null || m.v < 4 || m.gameStartTime) return null;
  return parseGammaTs(m.endDate);
}

/**
 * 回报保留率：晚跟价下每 1 美元的若中净赚，除以鲸鱼价下的。
 * ((1 − 晚跟价) / 晚跟价) ÷ ((1 − 鲸鱼价) / 鲸鱼价)。鲸鱼价不在 (0, 1) 里、晚跟价不在
 * (0, 1] 里是 null。价格没涨时不低于 1。
 */
export function retention(whale: number, later: number): number | null {
  if (!(whale > 0 && whale < 1) || !(later > 0 && later <= 1)) return null;
  return (1 - later) / later / ((1 - whale) / whale);
}

export function retentionGroup(r: number): RetentionKey {
  if (r >= 0.9) return "ge90";
  if (r >= 0.7) return "70to90";
  if (r >= 0.5) return "50to70";
  return "lt50";
}

/** 每 1 美元的回报：结算价 ÷ 买入价 − 1，不含手续费。 */
export const returnPerDollar = (entry: number, resolution: number): number =>
  resolution / entry - 1;

/** 买入价能不能用：在 (0, 1] 里。 */
const validEntry = (p: number | null): p is number =>
  p != null && Number.isFinite(p) && p > 0 && p <= 1;

export interface ReturnReading {
  /** 参与平均的已结算行（含平局）。 */
  n: number;
  /** 每 1 美元的平均回报；分出输赢的不到 FOLLOW_MIN_SAMPLE 是 null。 */
  mean: number | null;
}

/** 按某个价格买入的一组读数。 */
export interface FollowSide {
  /** 分出输赢的不到 FOLLOW_MIN_SAMPLE 时 rate、lo、hi 是 null。 */
  hit: HitRateReading;
  ret: ReturnReading;
}

export interface RetentionReading {
  key: RetentionKey;
  /** 这一组的行（已结算和还在等的都算）。 */
  rows: number;
  /** 占这一档有价格的行的比例；没有行是 null。 */
  share: number | null;
  /** 这一组按这一档的价格买入。 */
  atTier: FollowSide;
}

export interface FollowTierReading extends FollowTierDef {
  /** 有这一档价格的行（已结算和还在等的都算），不含那一刻已经收盘的。 */
  priced: number;
  /** 有这一档的价格，但到那一刻市场已经停止交易、这一档不算的行。 */
  afterClose: number;
  /** 按这一档的价格买入。 */
  atTier: FollowSide;
  /** 同一批行按鲸鱼成交价买入；鲸鱼成交价那一档是 null。 */
  atWhale: FollowSide | null;
  /** 回报保留率的分布；鲸鱼成交价那一档是 null。 */
  retention: RetentionReading[] | null;
  /** 保留率的中位数；鲸鱼成交价那一档、或者没有行是 null。 */
  medianRetention: number | null;
}

export interface FollowRules {
  windowDays: number;
  minSample: number;
  staleRetention: number;
  minuteToleranceSec: number;
  minuteTypes: readonly string[];
}

export const DEFAULT_FOLLOW_RULES: FollowRules = {
  windowDays: FOLLOW_WINDOW_DAYS,
  minSample: FOLLOW_MIN_SAMPLE,
  staleRetention: FOLLOW_STALE_RETENTION,
  minuteToleranceSec: MINUTE_PICK_TOLERANCE_SEC,
  minuteTypes: MINUTE_ALERT_TYPES,
};

export interface FollowReport {
  nowSec: number;
  window: { fromSec: number; toSec: number; days: number };
  ledger: {
    /** 窗口里买入的大额提醒（读得出来的）。 */
    rows: number;
    /** 窗口里缺字段、读不出来的大额行。 */
    skipped: number;
    /** 其中已结算的（结算价已回填）。 */
    settled: number;
    /** 落在几个市场上。 */
    markets: number;
  };
  /** 一分钟三档从哪一刻入库的提醒起才有（unix 秒）；null = 还没有加列的记录。 */
  minuteSince: number | null;
  tiers: FollowTierReading[];
  rules: FollowRules;
  elapsedMs: number | null;
  declarations: string[];
}

/**
 * 一档里的一行：买入价、鲸鱼价、结算价（没结算是 null）、市场。看到消息时跟单的报告
 * （./followLive.ts，S26）也按这个形状算。
 */
export interface FollowEntry {
  conditionId: string;
  entry: number;
  whale: number;
  resolution: number | null;
}

const resolutionOf = (r: FollowRow): number | null =>
  r.resolved && r.resolutionPrice != null && Number.isFinite(r.resolutionPrice)
    ? r.resolutionPrice
    : null;

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * 按 pick 取的价格买入：命中率（样本不足时不给）和每 1 美元的平均回报。看到消息时跟单的报告
 * （./followLive.ts）也用它。
 */
export function sideReading(
  entries: readonly FollowEntry[],
  pick: (e: FollowEntry) => number,
  minSample: number,
): FollowSide {
  const hit = tallyHitRate(
    entries.map((e) => ({
      conditionId: e.conditionId,
      verdict: (e.resolution == null
        ? "pending"
        : settleWon("BUY", pick(e), e.resolution)) as Verdict,
    })),
  );
  let n = 0;
  let sum = 0;
  for (const e of entries) {
    if (e.resolution == null) continue;
    n++;
    sum += returnPerDollar(pick(e), e.resolution);
  }
  const enough = hit.n >= minSample;
  return {
    hit: enough ? hit : { ...hit, rate: null, lo: null, hi: null },
    ret: { n, mean: enough && n > 0 ? sum / n : null },
  };
}

/** 一档的读数。纯函数。 */
export function followTier(
  def: FollowTierDef,
  rows: readonly FollowRow[],
  rules: FollowRules = DEFAULT_FOLLOW_RULES,
): FollowTierReading {
  const entries: FollowEntry[] = [];
  let afterClose = 0;
  for (const r of rows) {
    if (!(r.price > 0 && r.price < 1)) continue;
    const entry = def.key === "whale" ? r.price : r.marks[def.key];
    if (!validEntry(entry)) continue;
    if (closedBy(r, def.delaySec)) {
      afterClose++;
      continue;
    }
    entries.push({
      conditionId: r.conditionId,
      entry,
      whale: r.price,
      resolution: resolutionOf(r),
    });
  }
  const atTier = sideReading(entries, (e) => e.entry, rules.minSample);
  if (def.key === "whale") {
    return {
      ...def,
      priced: entries.length,
      afterClose,
      atTier,
      atWhale: null,
      retention: null,
      medianRetention: null,
    };
  }
  const groups = new Map<RetentionKey, FollowEntry[]>(
    RETENTION_GROUPS.map((g) => [g.key, []]),
  );
  const ratios: number[] = [];
  for (const e of entries) {
    // whale 在 (0, 1)、entry 在 (0, 1]，retention 一定有值。
    const r = retention(e.whale, e.entry) as number;
    ratios.push(r);
    groups.get(retentionGroup(r))?.push(e);
  }
  return {
    ...def,
    priced: entries.length,
    afterClose,
    atTier,
    atWhale: sideReading(entries, (e) => e.whale, rules.minSample),
    retention: RETENTION_GROUPS.map((g) => {
      const list = groups.get(g.key) ?? [];
      return {
        key: g.key,
        rows: list.length,
        share: entries.length > 0 ? list.length / entries.length : null,
        atTier: sideReading(list, (e) => e.entry, rules.minSample),
      };
    }),
    medianRetention: median(ratios),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");
const utcDayText = (sec: number): string => {
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

/** 卡片底部的口径说明，事先定好，不按结果改。 */
export function followDeclarations(
  rules: FollowRules,
  minuteSince: number | null,
): string[] {
  const since =
    minuteSince == null
      ? "这三列还没有加列的记录，所以三档都是空的。"
      : `这三列是 ${utcDayText(minuteSince)} UTC 加的，只给那之后入库的提醒回填，更早的提醒是空值，不往回补；成交 20 分钟之后的下一轮回填才取（回填 10 分钟一轮）。`;
  return [
    `只读 alerts 里近 ${rules.windowDays} 天买入的大额提醒（大额和聪明钱两类；每笔成交一行，冷却期内只入库、没有推送的也算）和 alert_outcomes 里回填好的价格与结算结果，不调上游，不写任何表。`,
    `延迟从鲸鱼成交的那一刻算。1、5、15 分钟三档取价格历史一分钟档里那一刻之前最近的点（最多往前 ${Math.round(rules.minuteToleranceSec / 60)} 分钟，那一段不是一分钟粒度就留空）；10 分钟、1 小时、24 小时三档用回填循环一直在存的价格（取离那一刻最近的点；2026-12-11 之前十分钟一个点，前后可能差 5 分钟，之后 7 天内一分钟一个点）。`,
    `1、5、15 分钟三档：${since}`,
    "到那一刻市场已经停止交易的行，这一档不算，跟不了（卡片上写「另有几条已收盘」）。收盘时间：5、15 分钟涨跌盘按 slug 里的窗口算；别的市场按本地缓存的 gamma endDate 算，比赛盘不用（它的 endDate 是开赛时刻，比赛中还在交易），成交时已经过了 endDate 的也不用。比赛盘的收盘时间不知道，大多在 24 小时内就打完了，1 小时、24 小时两档多半是收盘后的价，只当参考；标题那句话只说到 15 分钟。",
    "价格历史上的价不是卖一价，真去买还要多付半个价差，盘口薄的市场更多，所以每一档的读数都偏乐观。",
    "命中：结算价高于买入价算中，低于算不中，和逐笔战绩同一个判法；结算价在 50¢ 附近，或者等于买入价的算平局，不进分母。结算是 0 或 1 的市场，买入价几乎不影响中不中，晚跟的代价主要落在回报上。",
    "每 1 美元的回报 = 结算价 ÷ 买入价 − 1，不含手续费；平均是每条提醒各投 1 美元的平均，平局也算进去。便宜的冷门结果一旦猜中回报很高，会把平均拉上去。",
    "每一档旁边并排给同一批提醒按鲸鱼成交价买入的读数。各档的行不完全一样（有的价格没取到，一分钟三档只有加列之后的提醒），只有比同一批才看得出晚跟的代价。",
    `回报保留率 = ((1 − 晚跟价) ÷ 晚跟价) ÷ ((1 − 鲸鱼价) ÷ 鲸鱼价)，即若中时每 1 美元的净赚还剩几成；价格没涨或者更便宜的算在「不低于 90%」那组。分四组：不低于 90%、70% 到 90%、50% 到 70%、低于 ${Math.round(rules.staleRetention * 100)}%；低于 ${Math.round(rules.staleRetention * 100)}% 的就是合单推送里会标「已跑远」的那种。分布按这一档有价格的全部行算（含还没结算的），各组的命中率和回报只算已结算的。`,
    `分出输赢的不到 ${rules.minSample} 个时不给命中率和回报，写「样本不足」。区间是按市场数算的 95% 区间：同一个市场的提醒结算结果一样，市场数比提醒条数更能说明样本有多大。`,
    `只算已结算的。近 ${rules.windowDays} 天里结算慢的市场（长期的政治、年底的事件）大多还没结算，读数偏向结算快的市场。`,
    "这些读数只是离线参考，给「已跑远」的阈值提供依据，不进推送，不改任何已发布的数字。",
  ];
}

export function buildFollowReport(input: {
  rows: readonly FollowRow[];
  skipped: number;
  nowSec: number;
  minuteSince: number | null;
  elapsedMs?: number | null;
  rules?: FollowRules;
}): FollowReport {
  const rules = input.rules ?? DEFAULT_FOLLOW_RULES;
  const { rows } = input;
  const markets = new Set<string>();
  let settled = 0;
  for (const r of rows) {
    markets.add(r.conditionId.toLowerCase());
    if (resolutionOf(r) != null) settled++;
  }
  return {
    nowSec: input.nowSec,
    window: {
      fromSec: input.nowSec - rules.windowDays * 86_400,
      toSec: input.nowSec,
      days: rules.windowDays,
    },
    ledger: {
      rows: rows.length,
      skipped: input.skipped,
      settled,
      markets: markets.size,
    },
    minuteSince: input.minuteSince,
    tiers: FOLLOW_TIERS.map((def) => followTier(def, rows, rules)),
    rules,
    elapsedMs: input.elapsedMs ?? null,
    declarations: followDeclarations(rules, input.minuteSince),
  };
}

/**
 * 读提醒的查询，参数是窗口的起止（unix 秒）。json_valid 挡住坏行（json_extract 遇到坏
 * JSON 会报错）；`+a.type` 让 SQLite 走 created_at 的索引，不去扫整个类型（没有统计信息时
 * 它会挑 idx_alerts_type_dedup，把全部历史走一遍）。
 */
export const FOLLOW_LEDGER_SQL = `SELECT CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.conditionId', '$.side', '$.price',
                                     '$.slug', '$.eventSlug')
              END AS j,
              a.created_at,
              o.price_1m, o.price_5m, o.price_10m, o.price_15m, o.price_1h, o.price_24h,
              o.resolved, o.resolution_price
         FROM alerts a
         LEFT JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND a.created_at <= ?
          AND +a.type IN (${MINUTE_ALERT_TYPES.map((t) => `'${t}'`).join(", ")})`;

interface LedgerRow {
  j: string | null;
  created_at: number;
  price_1m: number | null;
  price_5m: number | null;
  price_10m: number | null;
  price_15m: number | null;
  price_1h: number | null;
  price_24h: number | null;
  resolved: number | null;
  resolution_price: number | null;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/**
 * 本地缓存的 gamma 市场信息（market_meta）里算收盘时间要用的三个字段，按 conditionId。
 * 只读缓存，不调上游；没有缓存的市场不在结果里。
 */
export function readCloseMeta(
  db: DB,
  conditionIds: readonly string[],
): Map<
  string,
  { endDate: string | null; gameStartTime: string | null; v: number | null }
> {
  const out = new Map<
    string,
    { endDate: string | null; gameStartTime: string | null; v: number | null }
  >();
  const ids = [...new Set(conditionIds)];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT condition_id,
                CASE WHEN json_valid(meta_json)
                     THEN json_extract(meta_json, '$.endDate', '$.gameStartTime', '$.v')
                END AS j
           FROM market_meta
          WHERE condition_id IN (${chunk.map(() => "?").join(", ")})`,
      )
      .all(...chunk) as { condition_id: string; j: string | null }[];
    for (const r of rows) {
      let v: unknown[] | null = null;
      try {
        v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
      } catch {
        v = null;
      }
      if (!Array.isArray(v)) continue;
      out.set(r.condition_id, {
        endDate: str(v[0]),
        gameStartTime: str(v[1]),
        v: num(v[2]),
      });
    }
  }
  return out;
}

/**
 * 读窗口里买入的大额行，连同各档价格、结算结果和市场的收盘时间（marketCloseTs；涨跌盘
 * 看 slug，别的读本地缓存的市场信息）。缺字段的行计入 skipped，卖出的不算。
 */
export function readFollowRows(
  db: DB,
  nowSec: number,
  windowDays: number = FOLLOW_WINDOW_DAYS,
): { rows: FollowRow[]; skipped: number } {
  const raw = db
    .prepare(FOLLOW_LEDGER_SQL)
    .all(nowSec - windowDays * 86_400, nowSec) as LedgerRow[];
  const rows: FollowRow[] = [];
  let skipped = 0;
  for (const r of raw) {
    let v: unknown[] | null = null;
    try {
      v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
    } catch {
      v = null;
    }
    if (!Array.isArray(v)) {
      skipped++;
      continue;
    }
    const [conditionId, side, price, slug, eventSlug] = v;
    if (
      typeof conditionId !== "string" ||
      (side !== "BUY" && side !== "SELL") ||
      num(price) == null
    ) {
      skipped++;
      continue;
    }
    if (side !== "BUY") continue;
    rows.push({
      conditionId,
      price: price as number,
      createdAt: r.created_at,
      marks: {
        "1m": num(r.price_1m),
        "5m": num(r.price_5m),
        "10m": num(r.price_10m),
        "15m": num(r.price_15m),
        "1h": num(r.price_1h),
        "24h": num(r.price_24h),
      },
      resolved: r.resolved === 1,
      resolutionPrice: num(r.resolution_price),
      closeTs: marketCloseTs({ slug: str(slug), eventSlug: str(eventSlug) }),
    });
  }
  const metas = readCloseMeta(
    db,
    rows.filter((r) => r.closeTs == null).map((r) => r.conditionId),
  );
  for (const r of rows) {
    if (r.closeTs != null) continue;
    r.closeTs = marketCloseTs({ meta: metas.get(r.conditionId) ?? null });
  }
  return { rows, skipped };
}

/** 管理接口用：读提醒、算报告、量用时。 */
export function loadFollowReport(db: DB, nowSec: number): FollowReport {
  const t0 = performance.now();
  const { rows, skipped } = readFollowRows(db, nowSec);
  const report = buildFollowReport({
    rows,
    skipped,
    nowSec,
    minuteSince: readMinuteMarksSince(db),
  });
  report.elapsedMs = Math.round(performance.now() - t0);
  return report;
}
