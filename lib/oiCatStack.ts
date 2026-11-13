import type { DB } from "./db";
import {
  OI_CAT_LAYERS,
  OI_PAGE_HOURLY_DAYS,
  OI_PAGE_REF_TOLERANCE_SEC,
} from "./oiRules";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";

// 全站未平仓量按品类(图表化 V17,2026-11-13;Coinglass「按交易所的持仓」的对应物)的读取层,
// /oi 那张堆叠面积读它。零上游,只读 series_cat_1h:每个整点拍一次的分品类合计,其中 oi 是
// 当时行情快照(成交前 1,000 个市场)所在事件的未平仓量,同一个事件只算一次(lib/seriesRollup.ts)。
// 所以几层加起来不是全站读数,是这些事件的那一部分;最近一个整点和全站读数比一下,页面写
// 覆盖了多少。
//
//   - 层:最近一个整点未平仓量最大的 OI_CAT_LAYERS 个品类(从下往上),最后一层是其余品类和
//     没有品类的合计(key null)。层由最近一个整点定,换区间颜色不变。
//   - 最近 OI_PAGE_HOURLY_DAYS 天每个整点一格;那个整点一行都没拍到是 null(画成断开),拍到了
//     某个品类没有行是 0(那一刻它没有市场在前 1,000 里)。
//   - 全部:每个 UTC 日最后拍到的那个整点一格。
//
// 只是展示和研究读数:不进告警、战绩、评分和信号。

export interface OiCatGrid {
  t0: number;
  step: number;
  /** values[层][格],整美元。 */
  values: (number | null)[][];
}

export interface OiCatStack {
  /** 从下往上每层的品类(series_cat_1h.category);null 是「其他」。没有读数是空的。 */
  keys: (string | null)[];
  hourly: OiCatGrid | null;
  daily: OiCatGrid | null;
  /** 第一个拍到的整点;没有是 null。 */
  since: number | null;
  /** 最近一个整点的合计,和那一刻前后 30 分钟以内最近的全站读数(没有是 null)。 */
  latest: { ts: number; total: number; global: number | null } | null;
}

const EMPTY: OiCatStack = {
  keys: [],
  hourly: null,
  daily: null,
  since: null,
  latest: null,
};

interface CatRow {
  ts: number;
  category: string;
  oi: number | null;
}

export function readOiCatStack(db: DB): OiCatStack {
  const span = db
    .prepare("SELECT MIN(ts) AS a, MAX(ts) AS b FROM series_cat_1h")
    .get() as { a: number | null; b: number | null };
  if (span.a == null || span.b == null) return EMPTY;
  const first = span.a;
  const last = span.b;

  const at = db.prepare(
    "SELECT ts, category, SUM(oi) AS oi FROM series_cat_1h WHERE ts = ? GROUP BY category",
  );
  const newest = at.all(last) as CatRow[];
  const ranked = newest
    .filter((r) => r.category !== "" && r.oi != null && r.oi > 0)
    .sort(
      (a, b) =>
        (b.oi as number) - (a.oi as number) ||
        a.category.localeCompare(b.category),
    )
    .slice(0, OI_CAT_LAYERS)
    .map((r) => r.category);
  const keys: (string | null)[] = [...ranked, null];
  const layerOf = (category: string): number => {
    const k = ranked.indexOf(category);
    return k < 0 ? ranked.length : k;
  };

  /** 一组行(同一个整点)落到第 j 格;一个品类都没有 oi 读数就不填(留 null)。 */
  const fill = (grid: (number | null)[][], j: number, rows: CatRow[]) => {
    if (!rows.some((r) => r.oi != null)) return;
    for (const layer of grid) layer[j] = 0;
    for (const r of rows) {
      if (r.oi == null) continue;
      const k = layerOf(r.category);
      grid[k][j] = (grid[k][j] as number) + r.oi;
    }
  };
  const blank = (n: number): (number | null)[][] =>
    keys.map(() => new Array<number | null>(n).fill(null));

  // 最近 30 天每个整点。
  const hours = OI_PAGE_HOURLY_DAYS * 24;
  const h0 = Math.max(first, last - (hours - 1) * HOUR_SEC);
  const nH = Math.floor((last - h0) / HOUR_SEC) + 1;
  const hv = blank(nH);
  const byHour = new Map<number, CatRow[]>();
  for (const r of db
    .prepare(
      `SELECT ts, category, SUM(oi) AS oi FROM series_cat_1h
        WHERE ts >= ? AND ts <= ? GROUP BY ts, category`,
    )
    .all(h0, last) as CatRow[]) {
    const list = byHour.get(r.ts);
    if (list) list.push(r);
    else byHour.set(r.ts, [r]);
  }
  for (const [ts, rows] of byHour) {
    const j = (ts - h0) / HOUR_SEC;
    if (Number.isInteger(j) && j >= 0 && j < nH) fill(hv, j, rows);
  }

  // 每个 UTC 日最后拍到的那个整点:一天一次索引查找,不扫全表。
  const d0 = Math.floor(first / DAY_SEC) * DAY_SEC;
  const nD = Math.floor((last - d0) / DAY_SEC) + 1;
  const dv = blank(nD);
  const lastIn = db.prepare(
    "SELECT MAX(ts) AS ts FROM series_cat_1h WHERE ts >= ? AND ts < ?",
  );
  for (let j = 0; j < nD; j++) {
    const d = d0 + j * DAY_SEC;
    const r = lastIn.get(d, d + DAY_SEC) as { ts: number | null };
    if (r.ts != null) fill(dv, j, at.all(r.ts) as CatRow[]);
  }

  let total = 0;
  for (const r of newest) total += r.oi ?? 0;
  const g = db
    .prepare(
      `SELECT oi FROM series_global
        WHERE ts >= ? AND ts <= ? AND oi IS NOT NULL
        ORDER BY ABS(ts - ?), ts LIMIT 1`,
    )
    .get(
      last - OI_PAGE_REF_TOLERANCE_SEC,
      last + OI_PAGE_REF_TOLERANCE_SEC,
      last,
    ) as { oi: number } | undefined;

  return {
    keys,
    hourly: { t0: h0, step: HOUR_SEC, values: hv },
    daily: { t0: d0, step: DAY_SEC, values: dv },
    since: first,
    latest: { ts: last, total: Math.round(total), global: g?.oi ?? null },
  };
}
