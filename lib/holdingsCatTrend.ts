import type { DB } from "./db";
import { DAILY_KEEP_DAYS } from "./smartPositions";

// 聪明钱敞口 · 按品类(图表化 V25,2026-11-14):持仓榜(/holdings)上那张堆叠面积的数。零上游,
// 只读按天存档 smart_positions_daily(每个 UTC 日最后一次持仓快照里,≥ 2 个池内钱包押着的
// 市场的一边,留 DAILY_KEEP_DAYS 天),按市场所在事件的品类(event_category)把那一天的现值加起来。
// 所以它说的是「聪明钱扎堆的那部分仓位」随时间怎么在品类之间挪,不是池子的全部敞口:只有一个
// 池内钱包押着的仓不进存档。
//
//   - 层:最后一天现值最大的 CAT_TREND_LAYERS 个品类(从下往上),最后一层是其余品类、没有品类的
//     和查不到事件的合计(key null)。层由最后一天定。
//   - 从存档第一天到最后一天每个 UTC 日一格;那天一行存档都没有是 null(画成断开),有存档但某个
//     品类没有行是 0。
//
// 只是展示:不进告警、战绩、评分和信号。

/** 单独成层的品类最多几个(系列色 4 个),其余并成一层。 */
export const CAT_TREND_LAYERS = 4;

export interface HoldingsCatTrend {
  /** 每一格的 UTC 日(YYYY-MM-DD),连续,从存档第一天到最后一天;没有存档是空的。 */
  days: string[];
  /** 从下往上每层的品类(event_category.category,gamma 的原名);null 是「其他」。 */
  keys: (string | null)[];
  /** values[层][格],整美元;那天没有存档是 null。 */
  values: (number | null)[][];
}

const EMPTY: HoldingsCatTrend = { days: [], keys: [], values: [] };
const DAY_MS = 86_400_000;

const nextDay = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

interface Row {
  day: string;
  category: string | null;
  v: number;
}

export function readHoldingsCatTrend(db: DB): HoldingsCatTrend {
  const span = db
    .prepare("SELECT MIN(day) AS a, MAX(day) AS b FROM smart_positions_daily")
    .get() as { a: string | null; b: string | null };
  if (span.a == null || span.b == null) return EMPTY;
  // 存档本来就只留 DAILY_KEEP_DAYS 天;清理晚一天的时候也只画这么多。
  const floor = new Date(
    Date.parse(`${span.b}T00:00:00Z`) - (DAILY_KEEP_DAYS - 1) * DAY_MS,
  )
    .toISOString()
    .slice(0, 10);
  const first = span.a > floor ? span.a : floor;
  const rows = db
    .prepare(
      `SELECT d.day AS day, NULLIF(ec.category, '') AS category, SUM(d.value_usd) AS v
         FROM smart_positions_daily d
         LEFT JOIN event_category ec ON ec.event_slug = d.event_slug
        WHERE d.day >= ?
        GROUP BY d.day, NULLIF(ec.category, '')`,
    )
    .all(first) as Row[];

  const last = span.b;
  const ranked = rows
    .filter((r) => r.day === last && r.category != null && r.v > 0)
    .sort(
      (a, b) =>
        b.v - a.v || (a.category as string).localeCompare(b.category as string),
    )
    .slice(0, CAT_TREND_LAYERS)
    .map((r) => r.category as string);
  const keys: (string | null)[] = [...ranked, null];
  const layerOf = (category: string | null): number => {
    const k = category == null ? -1 : ranked.indexOf(category);
    return k < 0 ? ranked.length : k;
  };

  const days: string[] = [];
  for (let d = first; d <= last; d = nextDay(d)) days.push(d);
  const index = new Map(days.map((d, i) => [d, i]));
  const values = keys.map(() =>
    new Array<number | null>(days.length).fill(null),
  );
  for (const r of rows) {
    const j = index.get(r.day);
    if (j == null) continue;
    if (values[0][j] == null) for (const layer of values) layer[j] = 0;
    const k = layerOf(r.category);
    values[k][j] = (values[k][j] as number) + r.v;
  }
  for (const layer of values) {
    for (let j = 0; j < layer.length; j++) {
      const v = layer[j];
      if (v != null) layer[j] = Math.round(v);
    }
  }
  return { days, keys, values };
}

// 页面每 60 秒拉一次 /api/holdings:存档一天才换一次(每小时的快照只改当天那一格),按「最后一天
// + 那天的快照时刻 + 品类表行数」记一份,同一个库文件不重算。
let memo: { key: string; value: HoldingsCatTrend } | null = null;

export function readHoldingsCatTrendCached(db: DB): HoldingsCatTrend {
  const tip = db
    .prepare(
      `SELECT day, MAX(snapshot_ts) AS ts, COUNT(*) AS n FROM smart_positions_daily
        WHERE day = (SELECT MAX(day) FROM smart_positions_daily)`,
    )
    .get() as { day: string | null; ts: number | null; n: number };
  const cats = (
    db.prepare("SELECT COUNT(*) AS n FROM event_category").get() as {
      n: number;
    }
  ).n;
  const key = `${db.name}|${tip.day}|${tip.ts}|${tip.n}|${cats}`;
  if (memo?.key === key) return memo.value;
  const value = readHoldingsCatTrend(db);
  memo = { key, value };
  return value;
}
