import { endingByHour } from "./boardLists";
import type { DB } from "./db";
import type { BoardRow } from "./marketsBoard";
import { GLOBAL_STEP_SEC } from "./seriesGlobal";
import { DAY_SEC, HOUR_SEC, hourOf } from "./seriesRollup";

// 首页指标条下面的小走势(图表化 V3,2026-11-13)的读取层。零上游,只读本地表;每条走势和
// 它上面那个数是同一种数法,只是摊到了时间上:
//
//   - 全站未平仓量:series_global 每 10 分钟一格的读数(lib/seriesGlobal.ts)。没读到的格是
//     null,线在那里断开,不拿前后的读数连过去。
//   - 24h 成交合计:每个整点拍下的分品类合计加起来(series_cat_1h,lib/seriesRollup.ts 的
//     snapshotCategories:那个整点之后 15 分钟内一轮完整快照见到的市场)。和指标条上的数一样,
//     是「那一刻快照里开着的市场」的 24h 成交,不是那一小时的成交。没拍到的整点是 null。
//   - 大单成交:series_flow_hour 每个整点小时的合计(单笔 $2,000 以上)。没读全的小时
//     (through 不到小时末,包括还没走完的这一小时)whole = false,是下限;指标条上的数只加
//     读全了的。没有那一小时的行是 null(没读到,不是 0)。
//   - 聪明钱净变动:smart_position_moves 里单笔 $1,000 以上的变动,按记下它的那一刻落到整点
//     小时:新开 + 加仓 − 减仓 − 清仓。从最近一次比过持仓往回 24 小时算,和指标条上的数是同
//     一段、同一个门槛,加起来就是它。一小时里没记下变动是 null:分不清是比过了没变化,还是
//     那一小时没比(持仓快照只留最近一次的统计)。
//   - 未来 24 小时:lib/boardLists.ts 的 endingByHour,和日历数的是同一批市场。
//
// 只是展示和研究读数:不写任何表,不进 alerts、战绩、评分、信号总线和推送。

/** 一个小时的大单读数。 */
export interface WhaleHour {
  usd: number;
  fills: number;
  /** 这一小时读全了(series_flow_hour.through 到了小时末)。 */
  whole: boolean;
}

export interface SmartHour {
  /** 新开 + 加仓 − 减仓 − 清仓(美元)。 */
  net: number;
  moves: number;
}

export interface HomeKpiTrend {
  /** 小时段横轴的起点:现在所在的整点往前 24 小时。一共 25 段,最后一段是还没走完的这一小时。 */
  from: number;
  /**
   * 全站未平仓量,第 i 格是 from + i × 600;没读数是 null。只到现在以前的最后一个读数为止
   * (后面不留空格),所以只有来了新读数它才变。
   */
  oi: (number | null)[];
  /** 每个整点拍下的 24h 成交合计,第 i 个是 from + i × 3600 那个整点;没拍到是 null。 */
  vol24: (number | null)[];
  /** 每个整点小时的大单,第 i 个是 from + i × 3600 那一小时;没有行是 null。 */
  whale: (WhaleHour | null)[];
  /**
   * 聪明钱每小时的净变动,第 i 个是 from + i × 3600 那一小时(这里的 from 跟着最近一次比过
   * 持仓的时刻 through 走,一般和上面的一样);只算 since 以后记下的。还没比过是 null。
   */
  smart: {
    from: number;
    since: number;
    through: number;
    hours: (SmartHour | null)[];
  } | null;
  /**
   * 未来 24 小时每小时要截止或开赛的市场,第 i 个是 from + i × 3600 那一小时(头一个小时从
   * 现在算起,最后一个到现在往后 24 小时为止);没有行情快照是 null。
   */
  ending: { from: number; hours: number[] } | null;
}

/** 小时段的个数:前 24 个整点小时加上还没走完的这一小时。 */
export const TREND_HOURS = 25;

function readOi(db: DB, from: number, nowSec: number): (number | null)[] {
  const n = Math.max(0, Math.floor((nowSec - from) / GLOBAL_STEP_SEC) + 1);
  const out: (number | null)[] = new Array(n).fill(null);
  const rows = db
    .prepare(
      `SELECT ts, oi FROM series_global
        WHERE oi IS NOT NULL AND ts >= ? AND ts <= ? ORDER BY ts`,
    )
    .all(from, nowSec) as { ts: number; oi: number }[];
  for (const r of rows) {
    const i = (r.ts - from) / GLOBAL_STEP_SEC;
    if (Number.isInteger(i) && i >= 0 && i < n) out[i] = r.oi;
  }
  while (out.length > 0 && out[out.length - 1] == null) out.pop();
  return out;
}

function readVol24(db: DB, from: number): (number | null)[] {
  const out: (number | null)[] = new Array(TREND_HOURS).fill(null);
  const rows = db
    .prepare(
      `SELECT ts, SUM(vol24) AS v, COUNT(vol24) AS k FROM series_cat_1h
        WHERE ts >= ? AND ts < ? GROUP BY ts`,
    )
    .all(from, from + TREND_HOURS * HOUR_SEC) as {
    ts: number;
    v: number | null;
    k: number;
  }[];
  for (const r of rows) {
    const i = (r.ts - from) / HOUR_SEC;
    if (Number.isInteger(i) && i >= 0 && i < TREND_HOURS && r.k > 0) {
      out[i] = r.v;
    }
  }
  return out;
}

function readWhaleHours(db: DB, from: number): (WhaleHour | null)[] {
  const out: (WhaleHour | null)[] = new Array(TREND_HOURS).fill(null);
  const rows = db
    .prepare(
      `SELECT ts, through, fills, usd FROM series_flow_hour
        WHERE ts >= ? AND ts < ?`,
    )
    .all(from, from + TREND_HOURS * HOUR_SEC) as {
    ts: number;
    through: number;
    fills: number;
    usd: number;
  }[];
  for (const r of rows) {
    const i = (r.ts - from) / HOUR_SEC;
    if (!Number.isInteger(i) || i < 0 || i >= TREND_HOURS) continue;
    out[i] = {
      usd: r.usd,
      fills: r.fills,
      whole: r.through >= r.ts + HOUR_SEC,
    };
  }
  return out;
}

function readSmartHours(
  db: DB,
  through: number | null,
  minUsd: number,
): HomeKpiTrend["smart"] {
  if (through == null) return null;
  const since = through - DAY_SEC;
  const from = hourOf(through) - (TREND_HOURS - 1) * HOUR_SEC;
  const hours: (SmartHour | null)[] = new Array(TREND_HOURS).fill(null);
  const rows = db
    .prepare(
      `SELECT (ts / ${HOUR_SEC}) * ${HOUR_SEC} AS h,
              SUM(CASE WHEN kind IN ('open', 'add') THEN usd ELSE -usd END) AS net,
              COUNT(*) AS n
         FROM smart_position_moves
        WHERE ts >= ? AND usd >= ?
        GROUP BY h`,
    )
    .all(since, minUsd) as { h: number; net: number; n: number }[];
  for (const r of rows) {
    const i = (r.h - from) / HOUR_SEC;
    if (!Number.isInteger(i) || i < 0 || i >= TREND_HOURS) continue;
    hours[i] = { net: Math.round(r.net), moves: r.n };
  }
  return { from, since, through, hours };
}

/**
 * 读首页指标条下面的几条小走势。smartAt 是最近一次比过持仓的时刻(lib/positionMoves.ts 的
 * latestComparedAt,指标条上的聪明钱净变动从它往回算),smartMinUsd 是那个数的门槛;rows
 * 是总表的行(没有行情快照时是 null)。nowSec 由调用方给,便于测试。
 */
export function readHomeKpiTrend(
  db: DB,
  nowSec: number,
  ctx: {
    smartAt: number | null;
    smartMinUsd: number;
    rows: readonly BoardRow[] | null;
  },
): HomeKpiTrend {
  const from = hourOf(nowSec) - (TREND_HOURS - 1) * HOUR_SEC;
  return {
    from,
    oi: readOi(db, from, nowSec),
    vol24: readVol24(db, from),
    whale: readWhaleHours(db, from),
    smart: readSmartHours(db, ctx.smartAt, ctx.smartMinUsd),
    ending: ctx.rows ? endingByHour(ctx.rows, nowSec) : null,
  };
}
