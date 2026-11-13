import type { DB } from "./db";
import { readOiGlobal } from "./oiBoard";
import { HOUR_SEC, hourOf } from "./seriesRollup";

// 首页「全站走势」(图表化 V6,2026-11-13)的读取层。零上游,只读本地表;三样共用一条时间轴:
//
//   - 全站未平仓量:series_global(Polymarket 的全站读数,10 分钟一读)。近 24 小时给 10 分钟
//     一格,近 30 天给每个整点小时的最后一个读数:和 /oi 的走势图是同一份(lib/oiBoard.ts 的
//     readOiGlobal)。
//   - 每小时成交:series_vol_1h,卷线卷完一小时记下的全站成交(这一小时有读数的市场逐个拿
//     累计成交减上一小时的,加起来;lib/seriesRollup.ts)。只算行情快照里的市场(成交最大的
//     1,000 个),刚进前 1,000 的市场头一个小时减不了,不在里面,所以比 Polymarket 全站的成交
//     小。两头都有的市场不到这一小时有读数的 VOL_PARTIAL_BELOW 是下限(上一小时的快照缺了
//     一大截);一个都没有是不知道(null,不是 0)。还没卷的这一小时现算:最新一轮完整快照的
//     累计成交减上一小时的小时线,是到那一刻为止的部分。
//   - 大单买卖:series_flow_hour 单笔 $2,000 以上那条线的主动买入(buy)和主动卖出
//     (usd − buy),和指标条上的「大单成交」同一批成交。through 没到小时末(包括还没走完的
//     这一小时)是没读全,是下限;没有那一小时的行是没读到。
//
// 一共 SITE_TREND_HOURS(31 天)个整点小时,最后一个是现在这一小时;本站开始记录之前的小时
// 不给。
// 页面在浏览器里按访客的时区把它们分成近 24 小时、近 7 天(每小时一段)和近 30 天(每天
// 一段):app/home/siteTrendView.ts。
//
// 只是展示和研究读数:不写任何表,不进 alerts、战绩、评分、信号总线和推送。

/**
 * 给多少个整点小时:页面最长看近 30 天,按访客的时区分日子,最早那一天的 0 点可能比 30 × 24
 * 小时前还早将近一天,所以多给一天。
 */
export const SITE_TREND_HOURS = 31 * 24;
/** 一小时里两头都有读数的市场不到有读数的这么多,那一小时的成交就是下限。 */
export const VOL_PARTIAL_BELOW = 0.8;

/** 对齐到格子的一段读数:第 i 格是 t0 + i × step;没读数是 null。 */
export interface TrendSeries {
  t0: number;
  step: number;
  values: (number | null)[];
}

export interface SiteTrendHours {
  /** 第一个小时的开始时刻;第 i 个是 t0 + i × 3600,最后一个是现在这一小时。 */
  t0: number;
  /** 全站成交(整美元);没记下是 null。 */
  vol: (number | null)[];
  /** 成交只算到一部分(下限)的小时,下标:现在这一小时、上一小时的快照缺了一大截的。 */
  volPartial: number[];
  /** 大单(单笔 $2,000 以上)的主动买入、主动卖出(整美元);没读到是 null。 */
  buy: (number | null)[];
  sell: (number | null)[];
  /** 大单没读全(下限)的小时,下标。 */
  whalePartial: number[];
}

export interface SiteTrend {
  nowSec: number;
  /** 三样各自最早有读数的整点小时;没有是 null。没记录的小时不是「没读到」。 */
  since: { oi: number | null; vol: number | null; whale: number | null };
  oi: {
    /** 最新读数;读数停了 stale。 */
    latest: { value: number; at: number; stale: boolean } | null;
    /** 近 24 小时,10 分钟一格。 */
    recent: TrendSeries;
    /** 近 30 天,每个整点小时的最后一个读数。 */
    hourly: TrendSeries;
  };
  hours: SiteTrendHours;
}

interface VolRow {
  ts: number;
  vol: number;
  markets: number;
  listed: number;
}

/**
 * 还没卷进小时线的这一小时:最新一轮完整快照(落在这一小时里)的累计成交,逐个减上一小时
 * 那根小时线的。两头都有的一个都没有(这一小时还没有完整的一轮、上一小时还没卷)是 null。
 */
function currentHourVolume(db: DB, hour: number): number | null {
  const sweep = db
    .prepare(
      `SELECT ts FROM series_sweep
        WHERE complete = 1 AND ts >= ? AND ts < ?
        ORDER BY ts DESC LIMIT 1`,
    )
    .get(hour, hour + HOUR_SEC) as { ts: number } | undefined;
  if (!sweep) return null;
  const row = db
    .prepare(
      `SELECT SUM(a.vol - b.vol) AS vol, COUNT(*) AS n
         FROM series_market_5m a
         JOIN series_market_1h b ON b.market_id = a.market_id AND b.ts = ?
        WHERE a.ts = ? AND a.vol IS NOT NULL AND b.vol IS NOT NULL
          AND a.vol >= b.vol`,
    )
    .get(hour - HOUR_SEC, sweep.ts) as { vol: number | null; n: number };
  return row.n > 0 && row.vol != null ? Math.round(row.vol) : null;
}

export function readSiteTrend(db: DB, nowSec: number): SiteTrend {
  const hourNow = hourOf(nowSec);
  const g = readOiGlobal(db, nowSec);

  const firstOf = (sql: string): number | null => {
    const r = db.prepare(sql).get() as { t: number | null } | undefined;
    return r?.t == null ? null : hourOf(r.t);
  };
  const since = {
    oi: g.since == null ? null : hourOf(g.since),
    vol: firstOf("SELECT MIN(ts) AS t FROM series_vol_1h WHERE markets > 0"),
    whale: firstOf("SELECT MIN(ts) AS t FROM series_flow_hour"),
  };
  const firsts = [since.oi, since.vol, since.whale].filter(
    (v): v is number => v != null,
  );
  // 本站开始记录之前的小时不给:起点是 31 天前和最早那个读数里晚的那个。
  const window0 = hourNow - (SITE_TREND_HOURS - 1) * HOUR_SEC;
  const t0 =
    firsts.length === 0
      ? hourNow + HOUR_SEC
      : Math.max(window0, Math.min(...firsts));
  const n = Math.max(0, (hourNow - t0) / HOUR_SEC + 1);
  const index = (ts: number): number | null => {
    const i = (ts - t0) / HOUR_SEC;
    return Number.isInteger(i) && i >= 0 && i < n ? i : null;
  };

  const vol: (number | null)[] = new Array(n).fill(null);
  const volPartial: number[] = [];
  const vols = db
    .prepare(
      "SELECT ts, vol, markets, listed FROM series_vol_1h WHERE ts >= ? AND ts <= ?",
    )
    .all(t0, hourNow) as VolRow[];
  for (const r of vols) {
    const i = index(r.ts);
    if (i == null || r.markets <= 0) continue;
    vol[i] = r.vol;
    if (r.markets < r.listed * VOL_PARTIAL_BELOW) volPartial.push(i);
  }
  const last = index(hourNow);
  if (last != null && vol[last] == null) {
    vol[last] = currentHourVolume(db, hourNow);
    if (vol[last] != null) volPartial.push(last);
  }

  const buy: (number | null)[] = new Array(n).fill(null);
  const sell: (number | null)[] = new Array(n).fill(null);
  const whalePartial: number[] = [];
  const flows = db
    .prepare(
      "SELECT ts, through, usd, buy FROM series_flow_hour WHERE ts >= ? AND ts <= ?",
    )
    .all(t0, hourNow) as {
    ts: number;
    through: number;
    usd: number;
    buy: number | null;
  }[];
  for (const r of flows) {
    const i = index(r.ts);
    // 买入那一列补列前的老行没有拆:分不出买卖,当没读到。
    if (i == null || r.buy == null) continue;
    buy[i] = r.buy;
    sell[i] = Math.max(0, r.usd - r.buy);
    if (r.through < r.ts + HOUR_SEC) whalePartial.push(i);
  }
  volPartial.sort((a, b) => a - b);
  whalePartial.sort((a, b) => a - b);

  return {
    nowSec,
    since,
    oi: {
      latest: g.oi,
      recent: { t0: g.recent.t0, step: g.recent.step, values: g.recent.oi },
      hourly: { t0: g.hourly.t0, step: g.hourly.step, values: g.hourly.oi },
    },
    hours: { t0, vol, volPartial, buy, sell, whalePartial },
  };
}
