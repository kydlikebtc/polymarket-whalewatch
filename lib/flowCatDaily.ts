import type { DB } from "./db";
import { FLOW_BUCKET, FLOW_LARGE_USD, FLOW_MID_USD } from "./flowBuckets";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";

// 资金流向页页尾「按品类的每天净流」(图表化 V18,2026-11-13;Coinglass「ETF 每日净流入按基金」的
// 对应物)的读取层。零上游,只读资金流小时桶:
//
//   - series_flow_1h 里单笔不小于最小金额的那几档(1–3 档,和市场表同一个口径),按 UTC 日和
//     市场加起来,每个市场经 series_market.event_slug → event_category 归到它事件的品类(和品类页
//     同一个规则:没有 event_category 行的事件没有品类)。
//   - 净流 = 主动买入 − 主动卖出(两个结果的买入加起来减两个结果的卖出),和页面品类表里的
//     「净买入」同一个数。
//   - 只算读全了的整点小时(series_flow_hour.through 到了整点 + 1 小时);每天带着读全了几个
//     小时,一个都没读全的那天是 null(断开,不是 0)。
//   - 层:这几天大单买卖合计最多的 FLOW_CAT_LAYERS 个品类各一层,其余并成「其他」(null):
//     没有品类的事件、不在快照字典里的小市场(id 0)和短周期涨跌盘(id −1)都在里面,所以几层
//     加起来是这几档在全站的净流。
//   - 最近 FLOW_CAT_DAYS 个 UTC 日,到最近一个读全了的整点小时为止;本站开始记录以前的日子
//     不列。
//
// 只是展示:不写 alerts,不进战绩、评分和信号。

/** 看多少个 UTC 日。 */
export const FLOW_CAT_DAYS = 30;
/** 单独成层的品类数,其余并成「其他」。 */
export const FLOW_CAT_LAYERS = 4;

export interface FlowCatDaily {
  /** 单笔多少美元起(和筛选条的最小金额一样)。 */
  minUsd: number;
  /** 层,从下往上(正的往上堆、负的往下堆都按这个顺序);最后一个 null 是「其他」。 */
  keys: (string | null)[];
  /** 第一天的 UTC 0 点;一天一格。 */
  t0: number;
  /** net[layer][day]:那天的买入减卖出(整美元);那天一个读全的小时都没有是 null。 */
  net: (number | null)[][];
  /** gross[layer]:这几天的买入加卖出,排层用的。 */
  gross: number[];
  /** 每天读全了几个整点小时(0–24)。 */
  hours: number[];
  /** 最近一个读全了的整点小时的结束时刻(最后一天到这儿为止)。 */
  end: number;
}

const minBucketOf = (minUsd: number): number =>
  minUsd >= FLOW_LARGE_USD
    ? FLOW_BUCKET.large
    : minUsd >= FLOW_MID_USD
      ? FLOW_BUCKET.mid
      : FLOW_BUCKET.small;

/**
 * end 是最近一个读全了的整点小时的结束时刻(readFlowSite 的 end);null 时没有可画的,答 null。
 * 一天里没读全的小时不加,读到几个写在 hours 里,页面把不满 24 小时的那天画浅一点。
 */
export function readFlowCatDaily(
  db: DB,
  end: number | null,
  minUsd: number,
): FlowCatDaily | null {
  if (end == null) return null;
  const first = db
    .prepare("SELECT MIN(ts) AS t FROM series_flow_hour")
    .get() as { t: number | null };
  if (first.t == null) return null;
  const lastDay = Math.floor((end - 1) / DAY_SEC) * DAY_SEC;
  const t0 = Math.max(
    lastDay - (FLOW_CAT_DAYS - 1) * DAY_SEC,
    Math.floor(first.t / DAY_SEC) * DAY_SEC,
  );
  const n = (lastDay - t0) / DAY_SEC + 1;

  const hours = new Array<number>(n).fill(0);
  const whole = db
    .prepare(
      `SELECT ts FROM series_flow_hour
        WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}`,
    )
    .all(t0, end) as { ts: number }[];
  for (const r of whole) {
    const d = Math.floor((r.ts - t0) / DAY_SEC);
    if (d >= 0 && d < n) hours[d] += 1;
  }

  // 先按 (日, 市场) 加,再接字典和事件品类:接表的行数是市场 × 天,不是小时桶的行数。
  // 除数写成整数字面量:better-sqlite3 把 JS 数绑成 REAL,绑进去的除数会让整除变成小数。
  const minBucket = minBucketOf(minUsd);
  const rows = db
    .prepare(
      `SELECT g.day AS day, COALESCE(c.category, '') AS cat,
              SUM(g.b) AS b, SUM(g.s) AS s
         FROM (SELECT (ts / ${DAY_SEC}) * ${DAY_SEC} AS day, market_id,
                      SUM(buy0 + buy1) AS b, SUM(sell0 + sell1) AS s
                 FROM series_flow_1h
                WHERE ts >= @from AND ts < @end
                  AND bucket >= ${minBucket} AND bucket <= ${FLOW_BUCKET.large}
                  AND ts IN (SELECT ts FROM series_flow_hour
                              WHERE ts >= @from AND ts < @end
                                AND through >= ts + ${HOUR_SEC})
                GROUP BY day, market_id) g
         LEFT JOIN series_market m ON m.id = g.market_id
         LEFT JOIN event_category c ON c.event_slug = m.event_slug
        GROUP BY g.day, cat`,
    )
    .all({ from: t0, end }) as {
    day: number;
    cat: string;
    b: number;
    s: number;
  }[];

  const grossOf = new Map<string, number>();
  for (const r of rows) {
    if (r.cat === "") continue;
    grossOf.set(r.cat, (grossOf.get(r.cat) ?? 0) + r.b + r.s);
  }
  const top = [...grossOf]
    .filter(([, g]) => g > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, FLOW_CAT_LAYERS)
    .map(([c]) => c);
  const keys: (string | null)[] = [...top, null];
  const layerOf = new Map(top.map((c, i) => [c, i]));
  const other = keys.length - 1;

  const net = keys.map((): (number | null)[] =>
    hours.map((h) => (h > 0 ? 0 : null)),
  );
  const gross = keys.map(() => 0);
  for (const r of rows) {
    const d = Math.floor((r.day - t0) / DAY_SEC);
    if (d < 0 || d >= n || hours[d] === 0) continue;
    const k = layerOf.get(r.cat) ?? other;
    net[k][d] = (net[k][d] ?? 0) + r.b - r.s;
    gross[k] += r.b + r.s;
  }
  return { minUsd, keys, t0, net, gross, hours, end };
}
