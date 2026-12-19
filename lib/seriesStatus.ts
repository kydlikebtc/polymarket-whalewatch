import {
  PERPS_STALE_AFTER_SEC,
  readPerpsRun,
  type PerpsRun,
} from "./perps/loop";
import { readPerpsUncategorized } from "./perps/board";
import {
  PERPS_TRADES_STALE_AFTER_SEC,
  readTradesRun,
  type PerpsTradesRun,
} from "./perps/trades";
import {
  CLARIFY_LABEL,
  CLARIFY_STALE_AFTER_SEC,
  readClarifyRun,
  type ClarifyRun,
} from "./clarifications";
import {
  MM_INV_LABEL,
  MM_INV_STALE_AFTER_SEC,
  readMmInventoryRun,
  type MmInventoryRun,
} from "./mmInventory";
import type { DB } from "./db";
import { FLOW_SETTLE_SEC } from "./flowBuckets";
import {
  KALSHI_LABELS,
  KALSHI_STALE_AFTER_SEC,
  readKalshiRun,
  type KalshiRun,
} from "./kalshiSweep";
import {
  LATEST_FRESH_SEC,
  SWEEP_LABEL,
  SWEEP_STEP_SEC,
  sweepSlot,
} from "./marketSnapshot";
import {
  BOARDS_LABEL,
  BOARDS_STALE_AFTER_SEC,
  readBoardsRun,
  type BoardsRun,
} from "./officialBoards";
import {
  readRewardsRun,
  REWARDS_LABEL,
  REWARDS_STALE_AFTER_SEC,
  type RewardsRun,
} from "./rewards";
import { readRewardsBookRun, type RewardsBookRun } from "./rewardsBooks";
import { GLOBAL_OI_LABEL } from "./seriesGlobal";
import { HOURLY_OI_LABEL, HOURLY_OI_TOP } from "./seriesOi";
import {
  FIRST_HOUR_KEY,
  HOUR_SEC,
  hourOf,
  ROLLED_HOUR_KEY,
} from "./seriesRollup";
import {
  readWipeoutCoverage,
  WIPEOUT_HOLDERS_LABEL,
  WIPEOUT_LIST_LABEL,
  WIPEOUT_RUN_KEY,
  type WipeoutGap,
} from "./settleWipeout";
import {
  readYieldRun,
  YIELD_LABELS,
  YIELD_STALE_AFTER_SEC,
  type YieldRun,
} from "./yieldSweep";

// 行情快照的运行读数(/manage「健康度」页那张卡,Coinglass 方向第一期,2026-11-10)。
//
// 回答三件事:快照还在不在按时跑、每一轮完整不完整;全站读数最近一次是什么时候;
// 方案里的第一道关卡(连续记录满 3 天、完整的轮次不少于 99%)过了没有。存储增速和
// 上游限流在同一页的另外两张卡上(存储台账、上游调用计量),这里只带上这几条循环自己
// 的标签近 24 小时的调用数,省得去翻。
//
// 第一期 ② 加了两块:逐小时未平仓量这一小时读了多少个市场(lib/seriesOi.ts),大单资金
// 流最近定稿到哪个小时、近 24 小时有几个小时读全了(lib/flowBuckets.ts)。
//
// 第一期 ③ 加了一块:结算清零记录近 24 小时记了几个市场、多少成本,记录从哪里开始、中间
// 缺不缺(lib/settleWipeout.ts)。
//
// 第三期 ④ 又加一块:尾盘年化与加总偏离那条循环最近一轮读了多少个负风险事件、多少个
// 盘口(lib/yieldSweep.ts),它的两个上游标签也算进下面的调用数。
//
// 第三期 ⑥ 再加一块:官方盈利榜那条循环最近一轮读到了哪几张榜(lib/officialBoards.ts),
// 它的上游标签也算进调用数。
//
// 第五期 G18 再加一块:跨平台价差那条循环最近一轮 Kalshi 的目录翻到哪、配上几个事件、读了
// 几个事件的报价(lib/kalshiSweep.ts),它的上游标签(kalshi)也算进调用数。
//
// Z3 再加一块:流动性奖励那条循环最近一轮翻了几页、存下多少个有奖励的市场(lib/rewards.ts),它的上游
// 标签(rewards)也算进调用数。
//
// Z5 再加一行:永续成交与爆仓那条循环最近一轮读了几个品种、新存下多少笔(lib/perps/trades.ts)。
//
// 全是本地点查和小范围扫描(series_sweep 三天 864 行,总表一两千行,小时线上至多 500
// 次主键定位,清零记录按结算时刻的索引扫一天的几百行),零上游,不数大表的行数。

/** 最近一轮完整的快照那一格比这还早:每 5 分钟一轮,等于连着三轮没成。 */
export const SNAPSHOT_STALE_AFTER_SEC = 20 * 60;
/** 最近一行全站读数那一格比这还早:每 10 分钟一行,等于连着三次没读到。 */
export const GLOBAL_STALE_AFTER_SEC = 40 * 60;
/** 第一道关卡:连续记录满这么多天,而且这段时间里完整的轮次不少于这个比例。 */
export const GATE_A_DAYS = 3;
export const GATE_A_COMPLETE_RATIO = 0.99;
/**
 * 逐小时未平仓量:快照照常在跑(近 90 分钟里完整的轮次不少于 15 轮,满的是 18 轮),却
 * 这么久没有一个市场读到新读数,就算停了。平时两次读数之间最长隔 20 来分钟。
 */
export const OI_STALE_AFTER_SEC = 90 * 60;
export const OI_STALE_MIN_SWEEPS = 15;
/** 大单资金流:当前这一小时每 5 分钟重算一次,这么久没重算就算停了。 */
export const FLOW_STALE_AFTER_SEC = 30 * 60;
/** 一个小时过完之后这么久,最后一次重算(定稿)应该已经做了:定稿的等待加一轮的间隔。 */
export const FLOW_DUE_AFTER_SEC = FLOW_SETTLE_SEC + 300;
/** 资金流的完整率看最近多少个该定稿的小时。 */
export const FLOW_WINDOW_HOURS = 24;
/** 结算清零记录:每 10 分钟一轮,这么久没有跑成一轮(列表读到了)就算停了。 */
export const WIPEOUT_STALE_AFTER_SEC = 40 * 60;
/**
 * 结算清零记录:近 24 小时读到名单的市场不少于这么多个,输的一侧却全都没有持有人,就
 * 提醒。上游只给赢的一侧时一行行都是 0 人,不报错;这么多个市场全是 0 不像真的。
 */
export const WIPEOUT_EMPTY_MIN_MARKETS = 10;

export interface SweepRecord {
  /** 5 分钟格(unix 秒)。 */
  ts: number;
  startedAt: number;
  ms: number;
  pages: number;
  listed: number;
  stored: number;
  complete: boolean;
  error: string | null;
}

/** 一段时间里的轮次:该有几轮、完整几轮、没读完几轮、一轮都没有的几格。 */
export interface SweepWindow {
  hours: number;
  expected: number;
  complete: number;
  partial: number;
  missed: number;
  /** complete / expected;一格都还不该有时 null。 */
  ratio: number | null;
  /** 完整轮次的平均、最长耗时(毫秒)。 */
  avgMs: number | null;
  maxMs: number | null;
}

export interface SeriesStatus {
  nowSec: number;
  /** 第一轮快照的格子;null = 还没跑过。 */
  firstSweepAt: number | null;
  lastSweep: SweepRecord | null;
  lastCompleteAt: number | null;
  /** 跑过,但最近一轮完整的比 20 分钟还旧(一轮完整的都没有时,从第一轮算起)。 */
  stale: boolean;
  windows: SweepWindow[];
  /** 总表(market_latest)里这一轮见到的市场。 */
  latest: {
    markets: number;
    /** 其中 2 小时内到期的短周期盘(只进总表,不存历史)。 */
    shortWindow: number;
    /** 其余市场里还没有分类的。 */
    uncategorized: number;
  };
  /** 字典里登记过的市场(存过历史的)。 */
  dictionary: number;
  /** 小时线卷到了哪个小时(开始时刻);null = 还没卷过。 */
  rolledHour: number | null;
  /** 第一根小时线是哪个小时。 */
  firstHour: number | null;
  /** 最近一行全站读数。 */
  global: {
    ts: number;
    oi: number | null;
    pusd: number | null;
    readAt: number;
  } | null;
  globalStale: boolean;
  /** 这几条循环自己的上游标签,近 24 小时。 */
  upstream: {
    label: string;
    calls: number;
    rateLimited: number;
    errors: number;
  }[];
  /** 逐小时未平仓量。 */
  oi: {
    /** 现在该读的市场:总表里最近两轮见到、排名在前 500 以内、不是短周期盘。 */
    top: number;
    /** 其中这一小时已经读到的。 */
    readThisHour: number;
    /** 其中上一小时读到的(看小时线)。 */
    readLastHour: number;
    /** 最近一次读到读数的时刻;null = 总表里一个读数都没有。 */
    lastReadAt: number | null;
  };
  /** 快照照常在跑,未平仓量却超过 90 分钟没有新读数。 */
  oiStale: boolean;
  /** 大单资金流。 */
  flow: {
    /** 第一行流水是哪个小时;null = 还没写过。 */
    firstHour: number | null;
    /** 最近一次重算的时刻(最新那个小时的流水)。 */
    lastRunAt: number | null;
    /** 最近一个读全并定稿的小时:哪个小时、多少笔、多少钱(美元)。 */
    lastSettled: { ts: number; fills: number; usd: number } | null;
    /** 近 24 个该定稿的小时里:该有几个、读全并定稿的几个。 */
    expected: number;
    settled: number;
  };
  /** 写过,但超过 30 分钟没重算。 */
  flowStale: boolean;
  /** 结算清零记录。 */
  wipeout: {
    /** 最近一轮跑成(列表读到了)的时刻;null = 还没跑成过。 */
    lastRunAt: number | null;
    /** 记录从哪个结算时刻开始;null = 还没跑成过。 */
    since: number | null;
    /** 没列到的那几段有几段(只记最近 20 段),最近的是哪一段。 */
    gaps: number;
    lastGap: WipeoutGap | null;
    /** 近 24 小时结算的市场里:记了几个,其中没读到名单的几个,名单里清零的成本(美元)。 */
    markets24h: number;
    unreadable24h: number;
    cost24h: number;
    /** 其中输的一侧名单上有人的几个。 */
    withHolders24h: number;
    /** 表里最新的一个结算时刻;null = 还没有记录。 */
    lastClosedAt: number | null;
  };
  /** 跑成过,但超过 40 分钟没有再跑成一轮。 */
  wipeoutStale: boolean;
  /** 近 24 小时读到名单的市场不少于 10 个,输的一侧却全都没有持有人。 */
  wipeoutEmpty: boolean;
  /** 尾盘年化与加总偏离那条循环的最近一轮;null = 还没跑过。 */
  yieldRun: YieldRun | null;
  /** 跑成过,但超过 40 分钟没有再跑成一轮。 */
  yieldStale: boolean;
  /** 官方盈利榜那条循环的最近一轮;null = 还没跑过。 */
  boardsRun: BoardsRun | null;
  /** 读到过,但超过 40 分钟没有再读到一张榜。 */
  boardsStale: boolean;
  /** 结算说明那条循环(W3)的最近一轮;null = 还没跑过。 */
  clarifyRun: ClarifyRun | null;
  /** 读到过,但超过 40 分钟没有再读到一页。 */
  clarifyStale: boolean;
  /** 做市商库存那条循环(W19)的最近一轮;null = 还没跑过。 */
  mmRun: MmInventoryRun | null;
  /** 读到过,但超过 2 小时没有再存下一行。 */
  mmStale: boolean;
  /** 跨平台价差那条循环(Kalshi)的最近一轮;null = 还没跑过。 */
  kalshiRun: KalshiRun | null;
  /** 读到过报价,但超过 40 分钟没有再读到。 */
  kalshiStale: boolean;
  /** 流动性奖励那条循环(Z3)的最近一轮;null = 还没跑过。 */
  rewardsRun: RewardsRun | null;
  /** 读到过,但超过 100 分钟没有再读到一页(连着三轮)。 */
  rewardsStale: boolean;
  /** 奖励估算(Z4)最近一次读盘口、算门槛;null = 还没读过。 */
  rewardsBooks: RewardsBookRun | null;
  /** 永续采集(Y5,lib/perps/loop.ts)最近的状态;没跑过是 null。 */
  perpsRun: PerpsRun | null;
  /** tickers 超过 10 分钟没成功(跑过才判)。 */
  perpsStale: boolean;
  /** 没分到上游四个品类里的永续品种（T27，总表归「其他」）。 */
  perpsUncategorized: string[];
  /** 永续成交与爆仓（Z5，lib/perps/trades.ts）最近一轮；没跑过是 null。 */
  perpsTrades: PerpsTradesRun | null;
  /** 读成功过，但超过 10 分钟没再读成功一个品种。 */
  perpsTradesStale: boolean;
  gateA: {
    /** 关卡的两条线:要连续记录多少天、完整的轮次不少于多少。 */
    needDays: number;
    needRatio: number;
    /** 从第一轮算起记录了多少天。 */
    days: number;
    /** 最近 3 天(记录不满 3 天时是全部)完整轮次的比例。 */
    ratio: number | null;
    /**
     * ok:满 3 天且不少于 99%;short:比例够,天数还不够;incomplete:比例不够;
     * none:还没跑过。
     */
    verdict: "ok" | "short" | "incomplete" | "none";
  };
}

function sweepWindow(
  db: DB,
  hours: number,
  curSlot: number,
  firstSlot: number | null,
): SweepWindow {
  const empty: SweepWindow = {
    hours,
    expected: 0,
    complete: 0,
    partial: 0,
    missed: 0,
    ratio: null,
    avgMs: null,
    maxMs: null,
  };
  if (firstSlot == null) return empty;
  // 只数已经过完的格子:正在跑的这一格不算进「该有」。
  const from = Math.max(firstSlot, curSlot - hours * 3600);
  const expected = Math.max(0, (curSlot - from) / SWEEP_STEP_SEC);
  if (expected === 0) return empty;
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(complete), 0) AS complete,
              COUNT(*) AS total,
              AVG(CASE WHEN complete = 1 THEN ms END) AS avgMs,
              MAX(CASE WHEN complete = 1 THEN ms END) AS maxMs
         FROM series_sweep WHERE ts >= ? AND ts < ?`,
    )
    .get(from, curSlot) as {
    complete: number;
    total: number;
    avgMs: number | null;
    maxMs: number | null;
  };
  return {
    hours,
    expected,
    complete: r.complete,
    partial: r.total - r.complete,
    missed: Math.max(0, expected - r.total),
    ratio: r.complete / expected,
    avgMs: r.avgMs == null ? null : Math.round(r.avgMs),
    maxMs: r.maxMs,
  };
}

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

export function readSeriesStatus(db: DB, nowSec: number): SeriesStatus {
  const curSlot = sweepSlot(nowSec);
  const firstSweepAt = (
    db.prepare("SELECT MIN(ts) AS t FROM series_sweep").get() as {
      t: number | null;
    }
  ).t;
  const last = db
    .prepare(
      `SELECT ts, started_at AS startedAt, ms, pages, listed, stored, complete, error
         FROM series_sweep ORDER BY ts DESC LIMIT 1`,
    )
    .get() as
    | (Omit<SweepRecord, "complete"> & { complete: number })
    | undefined;
  const lastCompleteAt = (
    db
      .prepare("SELECT MAX(ts) AS t FROM series_sweep WHERE complete = 1")
      .get() as { t: number | null }
  ).t;
  const latest = db
    .prepare(
      `SELECT COUNT(*) AS markets,
              COALESCE(SUM(short_window), 0) AS shortWindow,
              COALESCE(SUM(CASE WHEN short_window = 0 AND category IS NULL THEN 1 ELSE 0 END), 0)
                AS uncategorized
         FROM market_latest WHERE seen_at >= ?`,
    )
    .get(nowSec - LATEST_FRESH_SEC) as SeriesStatus["latest"];
  const dictionary =
    (
      db.prepare("SELECT MAX(id) AS m FROM series_market").get() as {
        m: number | null;
      }
    ).m ?? 0;
  const global =
    (db
      .prepare(
        "SELECT ts, oi, pusd, read_at AS readAt FROM series_global ORDER BY ts DESC LIMIT 1",
      )
      .get() as SeriesStatus["global"] | undefined) ?? null;
  const upstreamLabels = [
    SWEEP_LABEL,
    GLOBAL_OI_LABEL,
    HOURLY_OI_LABEL,
    WIPEOUT_LIST_LABEL,
    WIPEOUT_HOLDERS_LABEL,
    ...YIELD_LABELS,
    BOARDS_LABEL,
    CLARIFY_LABEL,
    MM_INV_LABEL,
    ...KALSHI_LABELS,
    REWARDS_LABEL,
  ];
  const upstream = db
    .prepare(
      `SELECT label, COALESCE(SUM(calls), 0) AS calls,
                COALESCE(SUM(rate_limited), 0) AS rateLimited,
                COALESCE(SUM(errors), 0) AS errors
           FROM upstream_calls
          WHERE bucket >= ? AND label IN (${upstreamLabels.map(() => "?").join(", ")})
          GROUP BY label ORDER BY label`,
    )
    .all(nowSec - 24 * 3600, ...upstreamLabels) as SeriesStatus["upstream"];
  const oi = readOiStatus(db, nowSec);
  const flow = readFlowStatus(db, nowSec);
  const wipeout = readWipeoutStatus(db, nowSec);
  const yieldRun = readYieldRun(db);
  const boardsRun = readBoardsRun(db);
  const clarifyRun = readClarifyRun(db);
  const mmRun = readMmInventoryRun(db);
  const kalshiRun = readKalshiRun(db);
  const rewardsRun = readRewardsRun(db);
  const perpsRun = readPerpsRun(db);
  const perpsTrades = readTradesRun(db);
  const recentSweeps = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM series_sweep WHERE complete = 1 AND ts >= ?",
      )
      .get(nowSec - OI_STALE_AFTER_SEC) as { n: number }
  ).n;

  const windows = [24, GATE_A_DAYS * 24].map((h) =>
    sweepWindow(db, h, curSlot, firstSweepAt),
  );
  const gateWindow = windows[1];
  const days =
    firstSweepAt == null ? 0 : Math.max(0, nowSec - firstSweepAt) / 86_400;
  const verdict: SeriesStatus["gateA"]["verdict"] =
    firstSweepAt == null || gateWindow.ratio == null
      ? "none"
      : gateWindow.ratio < GATE_A_COMPLETE_RATIO
        ? "incomplete"
        : days >= GATE_A_DAYS
          ? "ok"
          : "short";

  return {
    nowSec,
    firstSweepAt,
    lastSweep: last ? { ...last, complete: last.complete === 1 } : null,
    lastCompleteAt,
    // 一轮完整的都还没有时从第一轮算起:刚启动、头一轮没读成,不该立刻说「超过 20 分钟」。
    stale:
      firstSweepAt != null &&
      nowSec - (lastCompleteAt ?? firstSweepAt) > SNAPSHOT_STALE_AFTER_SEC,
    windows,
    latest,
    dictionary,
    rolledHour: readInt(db, ROLLED_HOUR_KEY),
    firstHour: readInt(db, FIRST_HOUR_KEY),
    global,
    globalStale: global != null && nowSec - global.ts > GLOBAL_STALE_AFTER_SEC,
    upstream,
    oi,
    // 只在快照照常跑的时候才说它停了:快照自己停了的话,上面那条已经说了,这里没得读。
    oiStale:
      oi.top > 0 &&
      recentSweeps >= OI_STALE_MIN_SWEEPS &&
      (oi.lastReadAt == null || nowSec - oi.lastReadAt > OI_STALE_AFTER_SEC),
    flow,
    flowStale:
      flow.lastRunAt != null && nowSec - flow.lastRunAt > FLOW_STALE_AFTER_SEC,
    wipeout,
    wipeoutStale:
      wipeout.lastRunAt != null &&
      nowSec - wipeout.lastRunAt > WIPEOUT_STALE_AFTER_SEC,
    wipeoutEmpty:
      wipeout.markets24h - wipeout.unreadable24h >= WIPEOUT_EMPTY_MIN_MARKETS &&
      wipeout.withHolders24h === 0,
    yieldRun,
    yieldStale:
      yieldRun?.lastOkAt != null &&
      nowSec - yieldRun.lastOkAt > YIELD_STALE_AFTER_SEC,
    boardsRun,
    boardsStale:
      boardsRun?.lastOkAt != null &&
      nowSec - boardsRun.lastOkAt > BOARDS_STALE_AFTER_SEC,
    clarifyRun,
    clarifyStale:
      clarifyRun?.lastOkAt != null &&
      nowSec - clarifyRun.lastOkAt > CLARIFY_STALE_AFTER_SEC,
    mmRun,
    mmStale:
      mmRun?.lastOkAt != null &&
      nowSec - mmRun.lastOkAt > MM_INV_STALE_AFTER_SEC,
    kalshiRun,
    kalshiStale:
      kalshiRun?.lastOkAt != null &&
      nowSec - kalshiRun.lastOkAt > KALSHI_STALE_AFTER_SEC,
    rewardsRun,
    rewardsStale:
      rewardsRun?.lastOkAt != null &&
      nowSec - rewardsRun.lastOkAt > REWARDS_STALE_AFTER_SEC,
    rewardsBooks: readRewardsBookRun(db),
    perpsRun,
    perpsUncategorized: readPerpsUncategorized(db),
    perpsStale:
      perpsRun?.tickersAt != null &&
      (perpsRun.tickersOkAt == null ||
        nowSec - perpsRun.tickersOkAt > PERPS_STALE_AFTER_SEC),
    perpsTrades,
    perpsTradesStale:
      perpsTrades?.lastOkAt != null &&
      nowSec - perpsTrades.lastOkAt > PERPS_TRADES_STALE_AFTER_SEC,
    gateA: {
      needDays: GATE_A_DAYS,
      needRatio: GATE_A_COMPLETE_RATIO,
      days,
      ratio: gateWindow.ratio,
      verdict,
    },
  };
}

function readOiStatus(db: DB, nowSec: number): SeriesStatus["oi"] {
  const hour = hourOf(nowSec);
  const scope = `l.seen_at >= ? AND l.short_window = 0
     AND l.market_id IS NOT NULL AND l.rank <= ?`;
  const fresh = nowSec - LATEST_FRESH_SEC;
  const now = db
    .prepare(
      `SELECT COUNT(*) AS top,
              COALESCE(SUM(CASE WHEN l.oi_at >= ? THEN 1 ELSE 0 END), 0) AS readThisHour
         FROM market_latest l WHERE ${scope}`,
    )
    .get(hour, fresh, HOURLY_OI_TOP) as { top: number; readThisHour: number };
  // 上一小时:这批市场各自那一根小时线有没有 oi。小时线按 (market_id, ts) 聚,这是至多
  // 500 次主键定位。
  const last = db
    .prepare(
      `SELECT COUNT(*) AS n FROM market_latest l
         JOIN series_market_1h b ON b.market_id = l.market_id AND b.ts = ?
        WHERE ${scope} AND b.oi IS NOT NULL`,
    )
    .get(hour - HOUR_SEC, fresh, HOURLY_OI_TOP) as { n: number };
  const lastReadAt = (
    db.prepare("SELECT MAX(oi_at) AS t FROM market_latest").get() as {
      t: number | null;
    }
  ).t;
  return {
    top: now.top,
    readThisHour: now.readThisHour,
    readLastHour: last.n,
    lastReadAt,
  };
}

function readFlowStatus(db: DB, nowSec: number): SeriesStatus["flow"] {
  const firstHour = (
    db.prepare("SELECT MIN(ts) AS t FROM series_flow_hour").get() as {
      t: number | null;
    }
  ).t;
  if (firstHour == null) {
    return {
      firstHour: null,
      lastRunAt: null,
      lastSettled: null,
      expected: 0,
      settled: 0,
    };
  }
  // 最新那个小时每一轮都重算,它的 updated_at 就是最近一次重算的时刻。
  const lastRunAt = (
    db
      .prepare(
        "SELECT updated_at AS t FROM series_flow_hour ORDER BY ts DESC LIMIT 1",
      )
      .get() as { t: number }
  ).t;
  // 读全并定稿:读到了这一小时的末尾,而且最后一次重算在定稿时刻之后。
  const settledWhere = `through >= ts + ${HOUR_SEC}
     AND updated_at >= ts + ${HOUR_SEC + FLOW_SETTLE_SEC}`;
  const lastSettled =
    (db
      .prepare(
        `SELECT ts, fills, usd FROM series_flow_hour
          WHERE ${settledWhere} ORDER BY ts DESC LIMIT 1`,
      )
      .get() as SeriesStatus["flow"]["lastSettled"] | undefined) ?? null;
  // 该定稿的小时:过完之后又过了定稿的等待和一轮的间隔。
  const lastDue = hourOf(nowSec - HOUR_SEC - FLOW_DUE_AFTER_SEC);
  const from = Math.max(
    firstHour,
    lastDue - (FLOW_WINDOW_HOURS - 1) * HOUR_SEC,
  );
  const expected = lastDue >= from ? (lastDue - from) / HOUR_SEC + 1 : 0;
  const settled =
    expected === 0
      ? 0
      : (
          db
            .prepare(
              `SELECT COUNT(*) AS n FROM series_flow_hour
                WHERE ts >= ? AND ts <= ? AND ${settledWhere}`,
            )
            .get(from, lastDue) as { n: number }
        ).n;
  return { firstHour, lastRunAt, lastSettled, expected, settled };
}

function readWipeoutStatus(db: DB, nowSec: number): SeriesStatus["wipeout"] {
  const coverage = readWipeoutCoverage(db);
  // 按结算时刻的索引圈出近 24 小时的行:平时两三百行。
  const day = db
    .prepare(
      `SELECT COUNT(*) AS n,
              COALESCE(SUM(holders IS NULL), 0) AS unreadable,
              COALESCE(SUM(cost), 0) AS cost,
              COALESCE(SUM(holders > 0), 0) AS withHolders
         FROM settle_wipeout WHERE closed_at >= ?`,
    )
    .get(nowSec - 24 * HOUR_SEC) as {
    n: number;
    unreadable: number;
    cost: number;
    withHolders: number;
  };
  const lastClosedAt = (
    db.prepare("SELECT MAX(closed_at) AS t FROM settle_wipeout").get() as {
      t: number | null;
    }
  ).t;
  return {
    lastRunAt: readInt(db, WIPEOUT_RUN_KEY),
    since: coverage.since,
    gaps: coverage.gaps.length,
    lastGap: coverage.gaps[coverage.gaps.length - 1] ?? null,
    markets24h: day.n,
    unreadable24h: day.unreadable,
    cost24h: day.cost,
    withHolders24h: day.withHolders,
    lastClosedAt,
  };
}
