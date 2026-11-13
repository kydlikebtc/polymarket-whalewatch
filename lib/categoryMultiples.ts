import {
  CATEGORY_MULTIPLES_OI_DAYS,
  CATEGORY_MULTIPLES_VOL_DAYS,
} from "./categoryRules";
import type { CategoryBoard } from "./categoryBoard";
import type { DB } from "./db";
import { HOUR_SEC } from "./seriesRollup";
import { filterCatKey } from "./siteFilterRules";
import { readCategoryVolumes, readSiteVolume } from "./volumeHistory";

// 品类小倍图(图表化 V14,2026-11-13;/category 表格上方一个品类一张小卡)的读取层。零上游,
// 只读两张本地表,每一样都和站里已有的一张图是同一种数法:
//
//   - 成交:市场日聚合(market_daily)最近 CATEGORY_MULTIPLES_VOL_DAYS 个 UTC 日,每个品类每天
//     单笔 ≥ $2k 的成交,和品类页的「成交额历史」(lib/volumeHistory.ts)同一份算法,只是窗口
//     短。不是表里「24h 成交」那种全部成交:更小的单子不在日聚合里。那一天全站一行日聚合都
//     没有是 null(没聚合,不知道),有行、这个品类没有成交是 0;窗口没盖住全天的那天是下限
//     (partial,三种范围共用)。品类跟着事件走,事件在 event_category 里没有行的不算任何品类。
//   - 未平仓量:分品类的整点合计(series_cat_1h)最近 CATEGORY_MULTIPLES_OI_DAYS 天每个整点,
//     和 /oi 的按品类堆叠(lib/oiCatStack.ts)、品类表里的未平仓量是同一种数:那一刻行情快照
//     (成交前 1,000 个市场)所在事件的未平仓量,同一个事件只算一次。那个整点一行都没拍到
//     (或者一行都没有 oi 读数)是 null,拍到了、这个品类没有行是 0。到最近一个拍到的整点为止。
//
// 两样都按筛选里的品类名(filterCatKey:上游没给品类的是「其他」)归,和品类表的行一一对上。
// 页面拿品类表的行顺序画卡,同一个指标所有卡用同一把刻度。
//
// 只是展示:不写任何表,不进告警、战绩、评分、信号总线和推送。

export interface CategoryMultiples {
  /** 成交:日聚合还一天都没有是 null。 */
  vol: {
    /** 连续的 UTC 日(YYYY-MM-DD),最早的在前,到日聚合最近一天为止。 */
    days: string[];
    /** 那一天全站有没有日聚合(没有的那天各品类都是 null)。 */
    known: boolean[];
    /** 那一天的窗口没盖住全天:数是下限。 */
    partial: boolean[];
    /** 品类名 → 每天单笔 ≥ $2k 的成交(整美元)。 */
    byCat: Record<string, (number | null)[]>;
  } | null;
  /** 未平仓量:分品类的整点合计一个都还没拍过是 null。 */
  oi: {
    /** 第一格的整点;一格一小时。 */
    t0: number;
    step: number;
    /** 每个整点有没有拍到(一行都没有,或者一行都没有 oi 读数,是 false)。 */
    known: boolean[];
    /** 品类名 → 每个整点的事件未平仓量(整美元)。 */
    byCat: Record<string, (number | null)[]>;
  } | null;
}

function readVol(db: DB): CategoryMultiples["vol"] {
  const site = readSiteVolume(db, CATEGORY_MULTIPLES_VOL_DAYS);
  if (site.days.length === 0) return null;
  const cats = readCategoryVolumes(db, site);
  const known = site.days.map((d) => d.usd != null);
  const byCat: Record<string, (number | null)[]> = {};
  for (const [key, byDay] of cats) {
    byCat[key] = site.days.map((d, i) =>
      known[i] ? Math.max(0, Math.round(byDay.get(d.day)?.usd ?? 0)) : null,
    );
  }
  return {
    days: site.days.map((d) => d.day),
    known,
    partial: site.days.map((d) => d.partial),
    byCat,
  };
}

function readOi(db: DB): CategoryMultiples["oi"] {
  const span = db.prepare("SELECT MAX(ts) AS b FROM series_cat_1h").get() as {
    b: number | null;
  };
  if (span.b == null) return null;
  const last = span.b;
  const n = CATEGORY_MULTIPLES_OI_DAYS * 24;
  const t0 = last - (n - 1) * HOUR_SEC;
  const rows = db
    .prepare(
      `SELECT ts, category, SUM(oi) AS oi, COUNT(oi) AS k FROM series_cat_1h
        WHERE ts >= ? AND ts <= ? GROUP BY ts, category`,
    )
    .all(t0, last) as {
    ts: number;
    category: string;
    oi: number | null;
    k: number;
  }[];
  const known = new Array<boolean>(n).fill(false);
  const sums = new Map<string, Map<number, number>>();
  for (const r of rows) {
    const j = (r.ts - t0) / HOUR_SEC;
    if (!Number.isInteger(j) || j < 0 || j >= n || r.k === 0) continue;
    known[j] = true;
    const key = filterCatKey(r.category);
    let byHour = sums.get(key);
    if (!byHour) sums.set(key, (byHour = new Map()));
    byHour.set(j, (byHour.get(j) ?? 0) + (r.oi ?? 0));
  }
  const byCat: Record<string, (number | null)[]> = {};
  for (const [key, byHour] of sums) {
    byCat[key] = known.map((k, j) =>
      k ? Math.max(0, Math.round(byHour.get(j) ?? 0)) : null,
    );
  }
  return { t0, step: HOUR_SEC, known, byCat };
}

export function readCategoryMultiples(db: DB): CategoryMultiples {
  return { vol: readVol(db), oi: readOi(db) };
}

/** /api/category 不带 slug 时的响应:品类表加上小倍图的数(读库失败或还没算是 null)。 */
export type CategoryIndex = CategoryBoard & {
  multiples: CategoryMultiples | null;
};
