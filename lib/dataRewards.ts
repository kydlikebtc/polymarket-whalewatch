import type { DataWindow } from "./dataApi";
import type { DB } from "./db";
import {
  readRewardsRun,
  REWARDS_STALE_AFTER_SEC,
  rewardDayOf,
} from "./rewards";

// 数据接口 · 流动性奖励（Z10，docs/api-access.md §28）的读取层。全部读奖励循环存下的两张表（lib/rewards.ts），
// 零上游：
//   - 列表：rewards_latest，此刻有奖励（每天 ≥ $1）的市场，按每天奖励从高到低；品类按事件从本站分类缓存取，
//     没有再看行情快照（和 /rewards 同一条）。估算不给（那是页面上的读数，有自己的门槛）。
//   - 历史：rewards_day，一个市场每个 UTC 日最后一次读到的每天奖励、最大价差、最小份数。只给过完的日子；
//     本站第一次记到这个市场以后、那天没有行的是 null（那天它不在每天 ≥ $1 的列表里，或者那天奖励循环没读到），
//     不是 0；第一次记到以前没有点。
//
// 只是行情和研究读数：不进评分、信号、推送和战绩。

const DAY = 86_400;

export interface DataRewardRow {
  conditionId: string;
  /** 这一轮按每天奖励从高到低的名次（1 起）。 */
  rank: number;
  question: string;
  groupItemTitle: string | null;
  marketSlug: string | null;
  eventSlug: string | null;
  /** 一级品类；不知道是 null。 */
  category: string | null;
  /** 每天的奖励（美元）。 */
  ratePerDay: number;
  /** 计分的最大价差（美分）和最小份数。 */
  maxSpreadCents: number;
  minSize: number;
  /** 上游的 market_competitiveness（口径没公开，只作参考）；没给是 null。 */
  competitiveness: number | null;
  /** 当前买一卖一价差（0–1 的价）。 */
  spread: number | null;
  volume24h: number | null;
  /** 第一个结果的价（0–1）和两个结果的名字。 */
  price: number | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 市场的截止时刻（unix 秒）；不知道是 null。 */
  marketEnd: number | null;
  /** 本站第一次在奖励列表里见到它、最近一次见到它的时刻。 */
  firstSeen: number;
  seenAt: number;
}

export interface DataRewards {
  /** 奖励列表最近一次读到的时刻；null = 还没读到过。 */
  readAt: number | null;
  /** 最近一次读到比 100 分钟还旧。 */
  stale: boolean;
  /** 全部有奖励（每天 ≥ $1）的市场数和每天合计（美元）。 */
  markets: number;
  totalRatePerDay: number;
  /** 回显：每天奖励至少多少美元；以及够这个数的市场有几个（rows 最多 limit 行）。 */
  minRatePerDay: number;
  matched: number;
  rows: DataRewardRow[];
}

interface ListRow {
  condition_id: string;
  rank: number;
  question: string;
  group_item_title: string | null;
  market_slug: string | null;
  event_slug: string | null;
  category: string | null;
  rate: number;
  max_spread: number;
  min_size: number;
  competitiveness: number | null;
  spread: number | null;
  volume_24h: number | null;
  price0: number | null;
  outcome0: string | null;
  outcome1: string | null;
  market_end: number | null;
  first_seen: number;
  seen_at: number;
}

const round = (v: number | null, digits: number): number | null => {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function readDataRewards(
  db: DB,
  nowSec: number,
  opts: { limit: number; minRatePerDay: number },
): DataRewards {
  const run = readRewardsRun(db);
  const readAt = run?.lastOkAt ?? null;
  const agg = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(rate), 0) AS s, COALESCE(SUM(rate >= ?), 0) AS matched
         FROM rewards_latest`,
    )
    .get(opts.minRatePerDay) as { n: number; s: number; matched: number };
  const rows = db
    .prepare(
      `SELECT r.condition_id, r.rank, r.question, r.group_item_title, r.market_slug, r.event_slug,
              COALESCE(NULLIF(ec.category, ''), NULLIF(l.category, '')) AS category,
              r.rate, r.max_spread, r.min_size, r.competitiveness, r.spread, r.volume_24h, r.price0,
              r.outcome0, r.outcome1, r.market_end, r.first_seen, r.seen_at
         FROM rewards_latest r
         LEFT JOIN event_category ec ON ec.event_slug = r.event_slug
         LEFT JOIN market_latest l ON l.condition_id = r.condition_id
        WHERE r.rate >= ?
        ORDER BY r.rate DESC, r.rank ASC LIMIT ?`,
    )
    .all(opts.minRatePerDay, opts.limit) as ListRow[];
  return {
    readAt,
    stale: readAt == null || nowSec - readAt > REWARDS_STALE_AFTER_SEC,
    markets: agg.n,
    totalRatePerDay: round(agg.s, 2) ?? 0,
    minRatePerDay: opts.minRatePerDay,
    matched: agg.matched,
    rows: rows.map((r) => ({
      conditionId: r.condition_id,
      rank: r.rank,
      question: r.question,
      groupItemTitle: r.group_item_title,
      marketSlug: r.market_slug,
      eventSlug: r.event_slug,
      category: r.category,
      ratePerDay: round(r.rate, 2) ?? 0,
      maxSpreadCents: r.max_spread,
      minSize: r.min_size,
      competitiveness: round(r.competitiveness, 4),
      spread: round(r.spread, 4),
      volume24h: round(r.volume_24h, 0),
      price: round(r.price0, 4),
      outcome0: r.outcome0,
      outcome1: r.outcome1,
      marketEnd: r.market_end,
      firstSeen: r.first_seen,
      seenAt: r.seen_at,
    })),
  };
}

export interface DataRewardPoint {
  /** 那一天 0 点（unix 秒，UTC）。 */
  ts: number;
  /** YYYY-MM-DD（UTC）。 */
  day: string;
  /** 那天最后一次读到的每天奖励（美元）、最大价差（美分）、最小份数；那天没有读数是 null，不是 0。 */
  ratePerDay: number | null;
  maxSpreadCents: number | null;
  minSize: number | null;
}

export interface DataRewardHistory {
  conditionId: string;
  /** 它此刻在奖励列表里的样子；此刻没有奖励（结束了、掉到每天 $1 以下，或者从来没有过）是 null。 */
  current: {
    question: string;
    groupItemTitle: string | null;
    marketSlug: string | null;
    eventSlug: string | null;
    rank: number;
    ratePerDay: number;
  } | null;
  /** 日子的范围：只给过完的 UTC 日；这个市场本站从来没有记到过奖励时是 null。 */
  window: DataWindow | null;
  /** 本站第一次记到这个市场的奖励那天；在那之前没有点。从来没有过是 null。 */
  recordedSince: number | null;
  /** 一天一项，从早到晚。 */
  points: DataRewardPoint[];
}

const isoDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function readRewardHistory(
  db: DB,
  conditionId: string,
  opts: { days: number; nowSec: number },
): DataRewardHistory {
  const cid = conditionId.toLowerCase();
  const cur = db
    .prepare(
      `SELECT question, group_item_title, market_slug, event_slug, rank, rate
         FROM rewards_latest WHERE condition_id = ?`,
    )
    .get(cid) as
    | {
        question: string;
        group_item_title: string | null;
        market_slug: string | null;
        event_slug: string | null;
        rank: number;
        rate: number;
      }
    | undefined;
  const current = cur
    ? {
        question: cur.question,
        groupItemTitle: cur.group_item_title,
        marketSlug: cur.market_slug,
        eventSlug: cur.event_slug,
        rank: cur.rank,
        ratePerDay: round(cur.rate, 2) ?? 0,
      }
    : null;
  const first = db
    .prepare("SELECT MIN(day) AS d FROM rewards_day WHERE condition_id = ?")
    .get(cid) as { d: number | null };
  const since = first.d ?? null;
  if (since == null) {
    return {
      conditionId: cid,
      current,
      window: null,
      recordedSince: null,
      points: [],
    };
  }
  const to = rewardDayOf(opts.nowSec);
  const from = to - opts.days * DAY;
  const start = Math.max(from, rewardDayOf(since));
  const rows = db
    .prepare(
      `SELECT day, rate_c, max_spread_t, min_size FROM rewards_day
        WHERE condition_id = ? AND day >= ? AND day < ? ORDER BY day`,
    )
    .all(cid, start, to) as {
    day: number;
    rate_c: number;
    max_spread_t: number;
    min_size: number;
  }[];
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const points: DataRewardPoint[] = [];
  for (let d = start; d < to; d += DAY) {
    const r = byDay.get(d);
    points.push({
      ts: d,
      day: isoDay(d),
      ratePerDay: r ? r.rate_c / 100 : null,
      maxSpreadCents: r ? r.max_spread_t / 10 : null,
      minSize: r ? r.min_size : null,
    });
  }
  return {
    conditionId: cid,
    current,
    window: { from, to },
    recordedSince: since,
    points,
  };
}
