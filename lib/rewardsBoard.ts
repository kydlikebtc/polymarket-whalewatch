import type { DB } from "./db";
import { readRewardsRun, REWARDS_STALE_AFTER_SEC } from "./rewards";
import {
  readRewardsBookRun,
  rewardsEstimateOpen,
  REWARDS_BOOK_FRESH_SEC,
  type RewardsBookRun,
} from "./rewardsBooks";
import {
  estimateReward,
  REWARDS_EST_OFFSET_CENTS,
  REWARDS_EST_SIDE_USD,
} from "./rewardsEstimate";

// 流动性奖励看板（/rewards）和市场卡「流动性奖励」一块的读层（Z4，2026-12-18）。零上游：只读奖励循环存下的
// rewards_latest（lib/rewards.ts、lib/rewardsBooks.ts），品类按事件从本站分类缓存（event_category）取，没有再看
// 行情快照（market_latest，前 1,000 的市场才有）；持仓奖励标记也来自行情快照（gamma 的 holdingRewardsEnabled），
// 不在前 1,000 的市场不知道，就不标。
//
// 口径：
//   - 每日奖励、最大价差、最小份数、竞争度、价差、24 小时成交、现价都是奖励列表那一轮上游给的数。
//   - 估算只在门槛开着（rewards_estimate_check 这一轮过了、而且不旧）的时候给；每一行还要有 70 分钟以内的盘口
//     读数、算得出中间价（lib/rewardsEstimate.ts 的 estimateReward：中间价上下 1¢ 各挂 $500）。
//   - 「—」是没有读数，不是 0：没有估算的行 est 是 null。
//
// 只是展示：不进评分、信号、推送和战绩。

/** 页面「每日奖励至少」的几档（美元）。第一档是存下来的下限，等于不筛。 */
export const REWARDS_MIN_CHOICES = [1, 10, 50, 100] as const;
export type RewardsMin = (typeof REWARDS_MIN_CHOICES)[number];
export const DEFAULT_REWARDS_MIN: RewardsMin = 10;
/** 一次最多回多少行（12-18 每天 ≥ $1 的市场是 7 千多个）。 */
export const REWARDS_BOARD_MAX_ROWS = 10_000;
/** 「每天奖励多」的那一格从多少美元起。 */
export const REWARDS_BIG_RATE = 100;

export function parseRewardsMin(
  raw: string | number | null | undefined,
): RewardsMin | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return (REWARDS_MIN_CHOICES as readonly number[]).includes(n)
    ? (n as RewardsMin)
    : null;
}

export interface RewardEstimateView {
  /** 中间价上下 1¢ 各挂 $500，按这一刻的盘口每天约分到多少（美元）。 */
  daily: number;
  /** 折成年化（小数，1 = 100%）。 */
  apr: number;
  /** 只有一边够最小份数（中间价在 0.10–0.90，按官方规则打三折）。 */
  oneSided: boolean;
  /** 这两张单占全体分数的比例（0–1）；≥ REWARDS_THIN_SHARE 是盘口薄。 */
  share: number;
  /** 盘口读的时刻。 */
  bookAt: number;
}

export interface RewardBoardRow {
  conditionId: string;
  question: string;
  eventSlug: string | null;
  groupItemTitle: string | null;
  /** gamma 的品类；不知道是 null。 */
  category: string | null;
  /** 每天的奖励（美元）。 */
  rate: number;
  /** 计分的最大价差（美分）和最小份数。 */
  maxSpread: number;
  minSize: number;
  /** 上游的 market_competitiveness；没给是 null。 */
  competitiveness: number | null;
  /** 当前价差（0–1 的价，0.01 = 1¢）。 */
  spread: number | null;
  vol24: number | null;
  /** 第一个结果的价和名字。 */
  price: number | null;
  outcome: string | null;
  /** 市场的截止时刻（秒）。 */
  marketEnd: number | null;
  /** 这一轮按每日奖励的名次。 */
  rank: number;
  /** 也开了持仓奖励（只知道行情快照里有的市场）。 */
  holding: boolean;
  est: RewardEstimateView | null;
}

export interface RewardsCheckView {
  at: number;
  /** 排名相关看前几个市场、实际算进去几个。 */
  top: number;
  n: number;
  rho: number | null;
  passed: boolean;
}

export interface RewardsBoard {
  nowSec: number;
  /** 奖励列表最近一次读到的时刻；null = 还没读到过。 */
  readAt: number | null;
  /** 最近一次读到比 100 分钟还旧。 */
  stale: boolean;
  /** 这一份按的「每日奖励至少」。 */
  min: RewardsMin;
  /** 全部（每天 ≥ $1）有奖励的市场数和每天合计。 */
  markets: number;
  totalRate: number;
  /** 每天 ≥ $100 的市场数和合计。 */
  big: number;
  bigRate: number;
  /** 上游竞争度是 0 的市场数和合计。 */
  zeroComp: number;
  zeroCompRate: number;
  /** 估算门槛这一轮的结果；还没读过盘口是 null。 */
  check: RewardsCheckView | null;
  /** 显不显示估算。 */
  estimate: boolean;
  /** 估算的假设：每边挂多少美元、离中间价几美分。 */
  estSideUsd: number;
  estOffsetCents: number;
  /** 每天 ≥ min 的市场数（rows 最多 REWARDS_BOARD_MAX_ROWS 行）。 */
  matched: number;
  rows: RewardBoardRow[];
}

interface Row {
  condition_id: string;
  question: string;
  event_slug: string | null;
  group_item_title: string | null;
  rate: number;
  max_spread: number;
  min_size: number;
  competitiveness: number | null;
  spread: number | null;
  volume_24h: number | null;
  price0: number | null;
  outcome0: string | null;
  market_end: number | null;
  rank: number;
  book_at: number | null;
  book_mid: number | null;
  book_q: number | null;
  category: string | null;
  holding: number | null;
}

const ROW_SELECT = `
  SELECT r.condition_id, r.question, r.event_slug, r.group_item_title, r.rate, r.max_spread,
         r.min_size, r.competitiveness, r.spread, r.volume_24h, r.price0, r.outcome0, r.market_end,
         r.rank, r.book_at, r.book_mid, r.book_q,
         COALESCE(NULLIF(ec.category, ''), NULLIF(l.category, '')) AS category,
         l.holding_rewards AS holding
    FROM rewards_latest r
    LEFT JOIN event_category ec ON ec.event_slug = r.event_slug
    LEFT JOIN market_latest l ON l.condition_id = r.condition_id`;

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const roundOrNull = (v: number | null, digits: number): number | null =>
  v == null || !Number.isFinite(v) ? null : round(v, digits);

/** 一行的估算：门槛开着、盘口读数新鲜、算得出中间价才有。 */
function estimateOf(
  r: Row,
  open: boolean,
  nowSec: number,
): RewardEstimateView | null {
  if (!open || r.book_at == null || r.book_mid == null || r.book_q == null) {
    return null;
  }
  if (nowSec - r.book_at > REWARDS_BOOK_FRESH_SEC) return null;
  const e = estimateReward({
    rate: r.rate,
    mid: r.book_mid,
    maxSpread: r.max_spread,
    minSize: r.min_size,
    bookQ: r.book_q,
  });
  if (!e) return null;
  return {
    daily: round(e.daily, 2),
    apr: round(e.apr, 4),
    oneSided: e.bidCounts !== e.askCounts,
    share: round(e.share, 4),
    bookAt: r.book_at,
  };
}

function toRow(r: Row, open: boolean, nowSec: number): RewardBoardRow {
  return {
    conditionId: r.condition_id,
    question: r.question,
    eventSlug: r.event_slug,
    groupItemTitle: r.group_item_title,
    category: r.category,
    rate: round(r.rate, 2),
    maxSpread: r.max_spread,
    minSize: r.min_size,
    competitiveness: roundOrNull(r.competitiveness, 4),
    spread: roundOrNull(r.spread, 4),
    vol24: roundOrNull(r.volume_24h, 0),
    price: roundOrNull(r.price0, 4),
    outcome: r.outcome0,
    marketEnd: r.market_end,
    rank: r.rank,
    holding: r.holding === 1,
    est: estimateOf(r, open, nowSec),
  };
}

const checkView = (run: RewardsBookRun | null): RewardsCheckView | null =>
  run == null
    ? null
    : { at: run.at, top: run.top, n: run.n, rho: run.rho, passed: run.passed };

export function readRewardsBoard(
  db: DB,
  nowSec: number,
  opts: { min?: RewardsMin } = {},
): RewardsBoard {
  const min = opts.min ?? DEFAULT_REWARDS_MIN;
  const run = readRewardsRun(db);
  const bookRun = readRewardsBookRun(db);
  const open = rewardsEstimateOpen(bookRun, nowSec);
  const readAt = run?.lastOkAt ?? null;
  const agg = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(rate), 0) AS s,
              COALESCE(SUM(rate >= ?), 0) AS big, COALESCE(SUM(CASE WHEN rate >= ? THEN rate END), 0) AS big_s,
              COALESCE(SUM(competitiveness = 0), 0) AS z,
              COALESCE(SUM(CASE WHEN competitiveness = 0 THEN rate END), 0) AS z_s,
              COALESCE(SUM(rate >= ?), 0) AS matched
         FROM rewards_latest`,
    )
    .get(REWARDS_BIG_RATE, REWARDS_BIG_RATE, min) as {
    n: number;
    s: number;
    big: number;
    big_s: number;
    z: number;
    z_s: number;
    matched: number;
  };
  const rows = db
    .prepare(
      `${ROW_SELECT} WHERE r.rate >= ? ORDER BY r.rate DESC, r.rank ASC LIMIT ?`,
    )
    .all(min, REWARDS_BOARD_MAX_ROWS) as Row[];
  return {
    nowSec,
    readAt,
    stale: readAt == null || nowSec - readAt > REWARDS_STALE_AFTER_SEC,
    min,
    markets: agg.n,
    totalRate: round(agg.s, 2),
    big: agg.big,
    bigRate: round(agg.big_s, 2),
    zeroComp: agg.z,
    zeroCompRate: round(agg.z_s, 2),
    check: checkView(bookRun),
    estimate: open,
    estSideUsd: REWARDS_EST_SIDE_USD,
    estOffsetCents: REWARDS_EST_OFFSET_CENTS,
    matched: agg.matched,
    rows: rows.map((r) => toRow(r, open, nowSec)),
  };
}

export interface MarketRewardCard {
  conditionId: string;
  rate: number;
  maxSpread: number;
  minSize: number;
  competitiveness: number | null;
  /** 按每日奖励排第几、一共几个有奖励的市场。 */
  rank: number;
  markets: number;
  /** 奖励从哪天开始（YYYY-MM-DD）；没写是 null。 */
  rewardStart: string | null;
  /** 奖励列表最近一次读到的时刻。 */
  readAt: number | null;
  stale: boolean;
  holding: boolean;
  /**
   * 估算：shown = 有；closed = 门槛没开（check 里是原因）；unread = 门槛开着，但这个市场不在每轮读盘口的前
   * 200 里、读数旧了、或盘口有一边没挂单。
   */
  estimateState: "shown" | "closed" | "unread";
  est: RewardEstimateView | null;
  check: RewardsCheckView | null;
  estSideUsd: number;
  estOffsetCents: number;
}

/** 一个市场现在的奖励（市场卡用）；没有奖励是 null。 */
export function readMarketRewardCard(
  db: DB,
  conditionId: string,
  nowSec: number,
): MarketRewardCard | null {
  const r = db
    .prepare(`${ROW_SELECT} WHERE r.condition_id = ?`)
    .get(conditionId.toLowerCase()) as Row | undefined;
  if (!r) return null;
  const extra = db
    .prepare("SELECT reward_start FROM rewards_latest WHERE condition_id = ?")
    .get(r.condition_id) as { reward_start: string | null };
  const total = db
    .prepare("SELECT COUNT(*) AS n FROM rewards_latest")
    .get() as { n: number };
  const run = readRewardsRun(db);
  const bookRun = readRewardsBookRun(db);
  const open = rewardsEstimateOpen(bookRun, nowSec);
  const row = toRow(r, open, nowSec);
  const readAt = run?.lastOkAt ?? null;
  return {
    conditionId: row.conditionId,
    rate: row.rate,
    maxSpread: row.maxSpread,
    minSize: row.minSize,
    competitiveness: row.competitiveness,
    rank: row.rank,
    markets: total.n,
    rewardStart: extra.reward_start,
    readAt,
    stale: readAt == null || nowSec - readAt > REWARDS_STALE_AFTER_SEC,
    holding: row.holding,
    estimateState: !open ? "closed" : row.est ? "shown" : "unread",
    est: row.est,
    check: checkView(bookRun),
    estSideUsd: REWARDS_EST_SIDE_USD,
    estOffsetCents: REWARDS_EST_OFFSET_CENTS,
  };
}
