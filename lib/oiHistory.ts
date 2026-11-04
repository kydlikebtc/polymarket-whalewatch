import type { DB } from "./db";
import { nextSnapshotDueBy, shiftDay } from "./oiSnapshot";
import {
  OI_HISTORY_MAX_DAYS,
  OI_HISTORY_RANGES,
  OI_MIN_VOLUME_USD,
  OI_WINDOW_MAX_HOURS,
  OI_WINDOW_MIN_HOURS,
  oiDirection,
  oiReading,
  type OiDirection,
  type OiHistoryRange,
  type OiReading,
} from "./oiRules";
import { dailyChanges, summarizeOiTrend, type OiTrendSummary } from "./oiTrend";
import { readCachedMarketBits } from "./settlementRadar";

// 一个市场的未平仓量多日走势(第二轮 U5,2026-11-04):市场卡第 04 段的曲线、
// 对外的 /api/oi-history/{cid}。上游的 /v2/oi 没有历史,只有现在;这里读的是
// 引擎每天 UTC 0 点后自己攒的快照(market_oi,留 35 天,lib/oiSnapshot.ts),
// 叠上市场日聚合(market_daily)里那天的成交和价格。**零上游。**
//
// 区间的终点是全站最近一次快照,不是这个市场自己最近一次读数:市场掉出快照
// 集合(近 3 天没有单笔 ≥$2k 的成交)以后,最近几天就是空的,照实空着。
//
// 价格:market_daily 只记那天成交最多的那个结果的第一笔、最后一笔 ≥$2k 成交的
// 价,而这个结果每天可能不同。二元市场一边的价约等于 1 − 另一边,所以统一折到
// 一边(本地缓存的第一个结果名;没缓存时取最近一天成交最多的那边)。那天没有
// ≥$2k 的成交就没有价格。
//
// **只是展示**:不进告警、信号、策略和战绩。负风险盘的读数跟着价格动,照画,
// 但不给读法(新钱进场之类),页面另写一句。

export interface OiHistoryPoint {
  /** 快照的 UTC 日。 */
  day: string;
  value: number;
  /** 实际读数时刻(unix 秒)。 */
  readAt: number;
}

export interface OiHistoryDay {
  /** 增减覆盖的 UTC 日:这天 0 点后读一次,次日 0 点后再读一次。 */
  day: string;
  oiStart: number;
  oiEnd: number;
  change: number;
  /** change ÷ oiStart;oiStart 是 0 时为 null。 */
  changePct: number | null;
  direction: OiDirection;
  /** 两次读数相隔的小时数;不在 21–27 小时之间就不像一天(windowOff)。 */
  windowHours: number;
  windowOff: boolean;
  /**
   * 那天单笔 ≥$2k 的成交合计。那天聚合过、这个市场没有这样的成交为 0;那天
   * 还没聚合为 null(不知道)。
   */
  volumeUsd: number | null;
  /** change ÷ volumeUsd;成交不到 OI_MIN_VOLUME_USD 为 null(与脉搏榜同一条线)。 */
  ratio: number | null;
  /** 只给二元市场,与脉搏榜同一套读法;负风险盘和还没查到标记的为 null。 */
  reading: OiReading | null;
  /** 那天第一笔、最后一笔 ≥$2k 成交的价,折到 `outcome` 那一边;没有为 null。 */
  priceFirst: number | null;
  priceLast: number | null;
}

export interface OiHistoryRangeSummary extends OiTrendSummary {
  range: OiHistoryRange;
}

export interface OiHistory {
  conditionId: string;
  /** none = 这个市场还没有任何未平仓量读数(或全站还没拍过快照)。 */
  status: "none" | "ok";
  /** 最近一天市场日聚合里的市场名;区间里没有为 null。 */
  title: string | null;
  /** 负风险盘;还没查到标记为 null。 */
  negRisk: boolean | null;
  /** 价格写的是哪一边。 */
  outcome: string | null;
  /** 全站最近一次快照的日子 —— 区间的终点。 */
  latestSnapDay: string | null;
  /** 最近一次快照比预期旧(引擎多半停过),与脉搏榜同一个时刻判。 */
  stale: boolean;
  /** 这个市场最早、最近一次读数(不限区间,快照留 35 天)。 */
  firstSnapDay: string | null;
  lastSnapDay: string | null;
  /** 近 OI_HISTORY_MAX_DAYS 天里这个市场的读数,按日子升序。 */
  points: OiHistoryPoint[];
  /** 相邻两天都有读数的增减,按日子升序。 */
  days: OiHistoryDay[];
  /** 7 / 14 / 30 天三档的汇总(status 为 none 时为空)。 */
  ranges: OiHistoryRangeSummary[];
}

interface DailyRow {
  day: string;
  title: string | null;
  volume_usd: number | null;
  top_outcome: string | null;
  price_first: number | null;
  price_last: number | null;
}

/**
 * 站内路由的限流:纯本地读(几次按索引的点查),给得宽;全站上限与对外的
 * /api/oi-history/{cid} 不共用 —— 那边零上游,不限流。
 */
export const OI_HISTORY_LIMITS = { perIp: 60, global: 600, cost: 1 };

const clamp01 = (p: number) => Math.min(1, Math.max(0, p));

export function buildOiHistory(
  db: DB,
  conditionId: string,
  opts: { nowSec?: number } = {},
): OiHistory {
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const cid = conditionId.toLowerCase();
  const latest = (
    db.prepare("SELECT MAX(snap_day) AS d FROM market_oi").get() as {
      d: string | null;
    }
  ).d;
  const span = db
    .prepare(
      "SELECT MIN(snap_day) AS lo, MAX(snap_day) AS hi FROM market_oi WHERE condition_id = ?",
    )
    .get(cid) as { lo: string | null; hi: string | null };
  const nr = db
    .prepare(
      `SELECT neg_risk AS nr FROM market_oi
       WHERE condition_id = ? AND neg_risk IS NOT NULL
       ORDER BY snap_day DESC LIMIT 1`,
    )
    .get(cid) as { nr: number } | undefined;
  const negRisk = nr == null ? null : nr.nr === 1;
  const stale = latest != null && now > nextSnapshotDueBy(latest);
  const base: OiHistory = {
    conditionId: cid,
    status: "none",
    title: null,
    negRisk,
    outcome: null,
    latestSnapDay: latest,
    stale,
    firstSnapDay: span.lo,
    lastSnapDay: span.hi,
    points: [],
    days: [],
    ranges: [],
  };
  if (latest == null || span.hi == null) return base;

  const snapFrom = shiftDay(latest, -OI_HISTORY_MAX_DAYS);
  const points = db
    .prepare(
      `SELECT snap_day AS day, value, read_at AS readAt FROM market_oi
       WHERE condition_id = ? AND snap_day >= ? AND snap_day <= ?
       ORDER BY snap_day`,
    )
    .all(cid, snapFrom, latest) as OiHistoryPoint[];
  const readAtOf = new Map(points.map((p) => [p.day, p.readAt]));
  const changes = dailyChanges(points);

  // 区间里的交易日:snapFrom … latest − 1。按天点查走主键 (day, condition_id),
  // 不扫 30 天里所有市场的行。
  const tradingDays = Array.from({ length: OI_HISTORY_MAX_DAYS }, (_, i) =>
    shiftDay(snapFrom, i),
  );
  const daily = db
    .prepare(
      `SELECT day, title, volume_usd, top_outcome, price_first, price_last
       FROM market_daily
       WHERE condition_id = ? AND day IN (${tradingDays.map(() => "?").join(",")})`,
    )
    .all(cid, ...tradingDays) as DailyRow[];
  const dailyOf = new Map(daily.map((r) => [r.day, r]));
  const latestDaily = [...daily].sort((a, b) => b.day.localeCompare(a.day));
  const aggregated = db.prepare(
    "SELECT 1 AS x FROM market_daily WHERE day = ? LIMIT 1",
  );

  const outcomes = readCachedMarketBits(db, [cid]).get(cid)?.outcomes ?? null;
  const outcome =
    outcomes?.[0] ??
    latestDaily.find((r) => r.top_outcome != null)?.top_outcome ??
    null;
  // 折到 outcome 那一边;对不上已知的两个结果名就不给。
  const align = (top: string | null, p: number | null): number | null => {
    if (p == null || top == null || outcome == null) return null;
    if (top === outcome) return p;
    if (outcomes == null || top === outcomes[1]) return clamp01(1 - p);
    return null;
  };

  const days: OiHistoryDay[] = changes.map((c) => {
    const md = dailyOf.get(c.day);
    const volumeUsd =
      md != null
        ? (md.volume_usd ?? 0)
        : aggregated.get(c.day) != null
          ? 0
          : null;
    const r0 = readAtOf.get(c.day) ?? 0;
    const r1 = readAtOf.get(shiftDay(c.day, 1)) ?? 0;
    const windowHours = (r1 - r0) / 3600;
    return {
      day: c.day,
      oiStart: c.oiStart,
      oiEnd: c.oiEnd,
      change: c.change,
      changePct: c.oiStart > 0 ? c.change / c.oiStart : null,
      direction: oiDirection(c.change, c.oiStart),
      windowHours,
      windowOff:
        windowHours < OI_WINDOW_MIN_HOURS || windowHours > OI_WINDOW_MAX_HOURS,
      volumeUsd,
      ratio:
        volumeUsd != null && volumeUsd >= OI_MIN_VOLUME_USD
          ? c.change / volumeUsd
          : null,
      reading:
        negRisk === false && volumeUsd != null
          ? oiReading(c.change, volumeUsd)
          : null,
      priceFirst: align(md?.top_outcome ?? null, md?.price_first ?? null),
      priceLast: align(md?.top_outcome ?? null, md?.price_last ?? null),
    };
  });

  const toDay = shiftDay(latest, -1);
  return {
    ...base,
    status: "ok",
    title: latestDaily.find((r) => r.title != null)?.title ?? null,
    outcome,
    points,
    days,
    ranges: OI_HISTORY_RANGES.map((range) => ({
      range,
      ...summarizeOiTrend(points, changes, shiftDay(latest, -range), toDay),
    })),
  };
}
