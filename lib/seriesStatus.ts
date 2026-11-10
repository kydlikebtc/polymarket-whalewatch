import type { DB } from "./db";
import {
  LATEST_FRESH_SEC,
  SWEEP_LABEL,
  SWEEP_STEP_SEC,
  sweepSlot,
} from "./marketSnapshot";
import { GLOBAL_OI_LABEL } from "./seriesGlobal";
import { FIRST_HOUR_KEY, ROLLED_HOUR_KEY } from "./seriesRollup";

// 行情快照的运行读数(/manage「健康度」页那张卡,Coinglass 方向第一期,2026-11-10)。
//
// 回答三件事:快照还在不在按时跑、每一轮完整不完整;全站读数最近一次是什么时候;
// 方案里的第一道关卡(连续记录满 3 天、完整的轮次不少于 99%)过了没有。存储增速和
// 上游限流在同一页的另外两张卡上(存储台账、上游调用计量),这里只带上这条循环自己
// 那两个标签近 24 小时的调用数,省得去翻。
//
// 全是本地点查和小范围扫描(series_sweep 三天 864 行),零上游,不数大表的行数。

/** 最近一轮完整的快照那一格比这还早:每 5 分钟一轮,等于连着三轮没成。 */
export const SNAPSHOT_STALE_AFTER_SEC = 20 * 60;
/** 最近一行全站读数那一格比这还早:每 10 分钟一行,等于连着三次没读到。 */
export const GLOBAL_STALE_AFTER_SEC = 40 * 60;
/** 第一道关卡:连续记录满这么多天,而且这段时间里完整的轮次不少于这个比例。 */
export const GATE_A_DAYS = 3;
export const GATE_A_COMPLETE_RATIO = 0.99;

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
  /** 这条循环自己的两个上游标签,近 24 小时。 */
  upstream: {
    label: string;
    calls: number;
    rateLimited: number;
    errors: number;
  }[];
  gateA: {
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
  const upstream = db
    .prepare(
      `SELECT label, COALESCE(SUM(calls), 0) AS calls,
                COALESCE(SUM(rate_limited), 0) AS rateLimited,
                COALESCE(SUM(errors), 0) AS errors
           FROM upstream_calls
          WHERE bucket >= ? AND label IN (?, ?)
          GROUP BY label ORDER BY label`,
    )
    .all(
      nowSec - 24 * 3600,
      SWEEP_LABEL,
      GLOBAL_OI_LABEL,
    ) as SeriesStatus["upstream"];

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
    gateA: { days, ratio: gateWindow.ratio, verdict },
  };
}
