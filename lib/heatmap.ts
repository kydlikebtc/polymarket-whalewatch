import { categoryCounts, isDefaultRow } from "./boardLists";
import type { DB } from "./db";
import { FLOW_BUCKET, FLOW_SETTLE_SEC } from "./flowBuckets";
import {
  HEATGRID_DAYS,
  HEATGRID_HOURS,
  HEATGRID_REST,
  HEATGRID_ROWS,
  pickTiles,
  tileOfRow,
  type HeatCatCount,
  type HeatCover,
  type HeatGrid,
  type HeatGridRow,
  type HeatPage,
  type HeatTile,
} from "./heatmapRules";
import { MARKET_DAILY_LAST_DAY_KEY } from "./marketDaily";
import { buildMarketsBoard } from "./marketsBoard";
import {
  CAT_SNAPSHOT_WITHIN_SEC,
  DAY_SEC,
  dayOf,
  FIRST_HOUR_KEY,
  HOUR_SEC,
  hourOf,
  ROLLED_HOUR_KEY,
} from "./seriesRollup";
import { filterCatKey } from "./siteFilterRules";

// 热力图页的读取层(Coinglass 方向第三期 ③ G6 + G7,2026-11-11)。只读本地表,零上游,
// 没有新表、没有新循环。路由(app/api/heatmap/route.ts)把这里的结果缓存半分钟,每个品类
// 一份压过的响应。
//
// 市场热力图(G6):总表(lib/marketsBoard.ts)里默认会显示的市场,一个市场一块,字段见
// lib/heatmapRules.ts 的 HeatTile。
//
// 品类 × 时间(G7),两档时间、两样数:
//
//   按小时(最近 48 个整点小时)
//     成交  每个整点那一轮行情快照(series_market_5m,整点之后 15 分钟内第一轮读完的)里
//           每个市场的累计成交,和下一个整点那一轮相减,按品类加起来。两轮里都有的市场才
//           算:一个小时里掉出前 1,000、或者收盘下架的市场,这一小时的量不知道,不算。
//     大单  资金流小时桶(series_flow_1h)1–3 档的买卖合计。这一小时没读全
//           (series_flow_hour.through 不到整点 + 1 小时)是下限,没有这一小时是没有读数。
//   按天(最近 30 个 UTC 日,到昨天为止)
//     成交  日线(series_market_1d)的累计成交,和前一天那一行相减。
//     大单  每日市场聚合(market_daily):本站每天零点过后把昨天全天单笔 $2,000 以上的成交
//           读一遍。≥ $10k = 全部减去 $2k–10k 那一档,≥ $50k = 鲸鱼那一档。那一天的窗口
//           没能盖住零点(truncated)是下限。
//
// 品类跟着事件走(和 /category 一样):市场 → 字典里的事件 slug → event_category。事件在
// event_category 里没有行的市场不算任何品类;有行、没有品类的是「其他」。
//
// 不算的市场:短周期涨跌盘(它们不进字典,资金流记在 -1 上;每日聚合里按 slug 认 5 分钟、
// 15 分钟那两种),没进过行情快照的小市场(资金流的 0;按天的大单里它们算,因为每日聚合
// 不看字典)。所以按小时和按天的大单不是同一个口径,页面上分开说。
//
// 已经过完的小时和天不会再变:算过的列记在 HeatMemo 里(路由放一份在进程里),之后只算
// 新的那一列。按小时的两样记的是每个市场的数,品类每次现查(字典 id → 品类也记着,查不到
// 的下次再查):事件晚一点才查到品类,它之前那几个小时也会算进去。按天的两样一天算一次
// (日线的成交要扫一遍字典,一年下来十几万个市场,几十毫秒),第二天整段重算。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和推送。

/** 每日聚合里认出来的短周期盘:slug 是 5 分钟、15 分钟涨跌盘的形状(lib/updown/slugs.ts)。 */
const SHORT_SLUG_SQL = `(COALESCE(d.slug, '') GLOB '*-updown-5m-*'
    OR COALESCE(d.slug, '') GLOB '*-updown-15m-*'
    OR COALESCE(d.event_slug, '') GLOB '*-updown-5m-*'
    OR COALESCE(d.event_slug, '') GLOB '*-updown-15m-*')`;
/**
 * 日线的成交只看截止时刻不早于这一段开头再往前这么多天的市场:过了截止日还在交易的
 * 市场(等结算、争议)也算进来,又不用每次把一整年的字典都翻一遍。
 */
const DAY_VOL_END_GRACE_SEC = 30 * DAY_SEC;
const IN_CHUNK = 500;
/** 按小时的两样各记几列算过的:一档 48 列,多留一些给跨过整点的那一刻。 */
const MEMO_MAX = 96;

/** (品类, 二级品类) 的 key:品类用筛选里的叫法,二级品类没有是 ''。 */
const aggKey = (category: string | null, subcategory: string | null): string =>
  `${filterCatKey(category)}\u0000${subcategory || ""}`;
const splitKey = (key: string): [cat: string, sub: string] => {
  const i = key.indexOf("\u0000");
  return [key.slice(0, i), key.slice(i + 1)];
};

type Big = [number, number, number];

/** 一列按品类加好的数。 */
interface VolCol {
  ok: boolean;
  by: Map<string, number>;
}
interface BigCol {
  cover: HeatCover;
  from: number | null;
  by: Map<string, Big>;
}
/** 按小时的一列:每个市场的数(字典 id),还没按品类加。 */
interface VolRaw {
  ok: boolean;
  rows: { id: number; d: number }[];
}
interface BigRaw {
  cover: HeatCover;
  rows: { id: number; bucket: number; usd: number }[];
}

/** 算过、不会再变的列。路由在进程里留一份;测试每次给一份新的。 */
export interface HeatMemo {
  /** key 是这一小时首尾那两轮快照的时刻。 */
  hourVol: Map<string, VolRaw>;
  hourBig: Map<number, BigRaw>;
  /** 按天的两样:key 是这一段的首尾和日线卷到了哪一天,变了整段重算。 */
  day: { key: string; vol: VolCol[]; big: BigCol[] } | null;
  /** 字典 id → (品类, 二级品类) 的 key;事件没有分类行的不记(下次再查)。 */
  dict: Map<number, string>;
}

export function newHeatMemo(): HeatMemo {
  return {
    hourVol: new Map(),
    hourBig: new Map(),
    day: null,
    dict: new Map(),
  };
}

function trim<K, V>(m: Map<K, V>): void {
  while (m.size > MEMO_MAX) {
    const first = m.keys().next();
    if (first.done) return;
    m.delete(first.value);
  }
}

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

const dayText = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
const daySec = (day: string): number | null => {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

/** 字典 id → (品类, 二级品类);事件在 event_category 里没有行的不在结果里。 */
function dictKeys(db: DB, ids: number[], memo: HeatMemo): Map<number, string> {
  const out = new Map<number, string>();
  const ask: number[] = [];
  for (const id of new Set(ids)) {
    const hit = memo.dict.get(id);
    if (hit != null) out.set(id, hit);
    else ask.push(id);
  }
  for (let i = 0; i < ask.length; i += IN_CHUNK) {
    const chunk = ask.slice(i, i + IN_CHUNK);
    const rows = db
      .prepare(
        `SELECT m.id AS id, ec.category AS category, ec.subcategory AS subcategory
           FROM series_market m
           JOIN event_category ec ON ec.event_slug = m.event_slug
          WHERE m.id IN (${chunk.map(() => "?").join(",")})`,
      )
      .all(...chunk) as {
      id: number;
      category: string | null;
      subcategory: string | null;
    }[];
    for (const r of rows) {
      const key = aggKey(r.category, r.subcategory);
      out.set(r.id, key);
      memo.dict.set(r.id, key);
    }
  }
  trimDict(memo);
  return out;
}

function trimDict(memo: HeatMemo): void {
  // 字典 id 一年十几万个;只留最近用到的几千个就够算 48 个小时。
  const MAX = 20_000;
  while (memo.dict.size > MAX) {
    const first = memo.dict.keys().next();
    if (first.done) return;
    memo.dict.delete(first.value);
  }
}

// ---------------------------------------------------------------- 按小时

/** 每个整点那一轮:整点之后 CAT_SNAPSHOT_WITHIN_SEC 以内第一轮读完的快照;没有是 null。 */
function hourRounds(db: DB, marks: number[]): Map<number, number | null> {
  const out = new Map<number, number | null>();
  if (marks.length === 0) return out;
  const rows = db
    .prepare(
      "SELECT ts FROM series_sweep WHERE complete = 1 AND ts >= ? AND ts < ? ORDER BY ts",
    )
    .pluck()
    .all(marks[0], marks[marks.length - 1] + CAT_SNAPSHOT_WITHIN_SEC) as number[];
  for (const mark of marks) {
    out.set(
      mark,
      rows.find((ts) => ts >= mark && ts < mark + CAT_SNAPSHOT_WITHIN_SEC) ??
        null,
    );
  }
  return out;
}

function hourVolCols(db: DB, cols: number[], memo: HeatMemo): VolRaw[] {
  const rounds = hourRounds(db, [...cols, cols[cols.length - 1] + HOUR_SEC]);
  const pair = db.prepare(
    `SELECT y.market_id AS id, MAX(0, y.vol - x.vol) AS d
       FROM series_market_5m x
       JOIN series_market_5m y ON y.ts = ? AND y.market_id = x.market_id
      WHERE x.ts = ? AND x.vol IS NOT NULL AND y.vol IS NOT NULL`,
  );
  return cols.map((h): VolRaw => {
    const a = rounds.get(h) ?? null;
    const b = rounds.get(h + HOUR_SEC) ?? null;
    if (a == null || b == null) return { ok: false, rows: [] };
    const memoKey = `${a}:${b}`;
    const hit = memo.hourVol.get(memoKey);
    if (hit) return hit;
    const rows = pair.all(b, a) as { id: number; d: number }[];
    const col: VolRaw = {
      ok: rows.length > 0,
      rows: rows.filter((r) => r.d > 0),
    };
    memo.hourVol.set(memoKey, col);
    trim(memo.hourVol);
    return col;
  });
}

function hourBigCols(db: DB, cols: number[], memo: HeatMemo): BigRaw[] {
  const hours = new Map(
    (
      db
        .prepare(
          "SELECT ts, through, updated_at AS updatedAt FROM series_flow_hour WHERE ts >= ? AND ts <= ?",
        )
        .all(cols[0], cols[cols.length - 1]) as {
        ts: number;
        through: number;
        updatedAt: number;
      }[]
    ).map((r) => [r.ts, r]),
  );
  const flows = db.prepare(
    `SELECT market_id AS id, bucket, buy0 + sell0 + buy1 + sell1 AS usd
       FROM series_flow_1h
      WHERE ts = ? AND market_id > 0 AND bucket IN (?, ?, ?)`,
  );
  return cols.map((h): BigRaw => {
    const hour = hours.get(h);
    if (!hour) return { cover: "none", rows: [] };
    const hit = memo.hourBig.get(h);
    if (hit) return hit;
    const col: BigRaw = {
      cover: hour.through >= h + HOUR_SEC ? "full" : "partial",
      rows: flows.all(
        h,
        FLOW_BUCKET.small,
        FLOW_BUCKET.mid,
        FLOW_BUCKET.large,
      ) as BigRaw["rows"],
    };
    // 定稿了(过完整点之后又等了 10 分钟)才记住:之前每一轮都可能重算这一小时。
    if (hour.updatedAt >= h + HOUR_SEC + FLOW_SETTLE_SEC) {
      memo.hourBig.set(h, col);
      trim(memo.hourBig);
    }
    return col;
  });
}

/** 按小时的两样:每个市场的数按它现在查得到的品类加起来;查不到品类的不算。 */
function hourByCategory(
  db: DB,
  vol: VolRaw[],
  big: BigRaw[],
  memo: HeatMemo,
): { vol: VolCol[]; big: BigCol[] } {
  const ids: number[] = [];
  for (const c of vol) for (const r of c.rows) ids.push(r.id);
  for (const c of big) for (const r of c.rows) ids.push(r.id);
  const keys = dictKeys(db, ids, memo);
  return {
    vol: vol.map((c): VolCol => {
      const by = new Map<string, number>();
      for (const r of c.rows) {
        const key = keys.get(r.id);
        if (key != null) by.set(key, (by.get(key) ?? 0) + r.d);
      }
      return { ok: c.ok, by };
    }),
    big: big.map((c): BigCol => {
      const by = new Map<string, Big>();
      for (const r of c.rows) {
        const key = keys.get(r.id);
        if (key == null) continue;
        const b = by.get(key) ?? [0, 0, 0];
        b[0] += r.usd;
        if (r.bucket >= FLOW_BUCKET.mid) b[1] += r.usd;
        if (r.bucket >= FLOW_BUCKET.large) b[2] += r.usd;
        by.set(key, b);
      }
      return { cover: c.cover, from: null, by };
    }),
  };
}

// ---------------------------------------------------------------- 按天

function dayVolCols(
  db: DB,
  cols: number[],
  lastFinal: number | null,
): VolCol[] {
  // known = 0 的那几组是事件没有分类行的市场:不算进任何品类,只用来说「这一天有读数」。
  const rows = db
    .prepare(
      `SELECT y.ts AS day, ec.event_slug IS NOT NULL AS known,
              ec.category AS category, ec.subcategory AS subcategory,
              SUM(MAX(0, y.vol - x.vol)) AS v
         FROM series_market m
         JOIN series_market_1d y ON y.market_id = m.id AND y.ts >= ? AND y.ts <= ?
         JOIN series_market_1d x ON x.market_id = m.id AND x.ts = y.ts - ${DAY_SEC}
         LEFT JOIN event_category ec ON ec.event_slug = m.event_slug
        WHERE (m.end_ts IS NULL OR m.end_ts >= ?)
          AND x.vol IS NOT NULL AND y.vol IS NOT NULL
        GROUP BY y.ts, known, ec.category, ec.subcategory`,
    )
    .all(
      cols[0],
      cols[cols.length - 1],
      cols[0] - DAY_SEC - DAY_VOL_END_GRACE_SEC,
    ) as {
    day: number;
    known: number;
    category: string | null;
    subcategory: string | null;
    v: number;
  }[];
  const seen = new Set(rows.map((r) => r.day));
  const out = cols.map(
    (d): VolCol => ({
      // 日线要等这一天最后一个小时卷完才是全天的。
      ok: seen.has(d) && lastFinal != null && d <= lastFinal,
      by: new Map(),
    }),
  );
  const index = new Map(cols.map((d, i) => [d, i]));
  for (const r of rows) {
    const i = index.get(r.day);
    if (i == null || !out[i].ok || !r.known || !(r.v > 0)) continue;
    const key = aggKey(r.category, r.subcategory);
    out[i].by.set(key, (out[i].by.get(key) ?? 0) + r.v);
  }
  return out;
}

function dayBigCols(db: DB, cols: number[]): BigCol[] {
  const cover = db.prepare(
    `SELECT MAX(covered_from_sec) AS covered, MAX(truncated) AS truncated, COUNT(*) AS n
       FROM market_daily WHERE day = ?`,
  );
  const sums = db.prepare(
    `SELECT ec.category AS category, ec.subcategory AS subcategory,
            SUM(d.volume_usd) AS v2,
            SUM(d.volume_usd - COALESCE(d.small_usd, 0)) AS v10,
            SUM(COALESCE(d.whale_usd, 0)) AS v50
       FROM market_daily d
       JOIN event_category ec ON ec.event_slug = d.event_slug
      WHERE d.day = ? AND NOT ${SHORT_SLUG_SQL}
      GROUP BY ec.category, ec.subcategory`,
  );
  return cols.map((d): BigCol => {
    const day = dayText(d);
    const c = cover.get(day) as {
      covered: number | null;
      truncated: number | null;
      n: number;
    };
    // 这一天还没聚合(零点过后半小时内,或者引擎那天停着):没有读数,下次再看。
    if (!c || c.n === 0) return { cover: "none", from: null, by: new Map() };
    const by = new Map<string, Big>();
    for (const r of sums.all(day) as {
      category: string | null;
      subcategory: string | null;
      v2: number | null;
      v10: number | null;
      v50: number | null;
    }[]) {
      by.set(aggKey(r.category, r.subcategory), [
        Math.max(0, Math.round(r.v2 ?? 0)),
        Math.max(0, Math.round(r.v10 ?? 0)),
        Math.max(0, Math.round(r.v50 ?? 0)),
      ]);
    }
    const partial = (c.truncated ?? 0) > 0 || (c.covered ?? d) > d;
    return {
      cover: partial ? "partial" : "full",
      from: partial ? (c.covered ?? null) : null,
      by,
    };
  });
}

/**
 * 按天的两样一起算,一天一次:这一段的首尾、日线卷到了哪一天、每日聚合做到了哪一天,
 * 有一样变了就整段重算(品类也跟着重新查)。
 */
function dayGrid(
  db: DB,
  cols: number[],
  lastFinal: number | null,
  memo: HeatMemo,
): { vol: VolCol[]; big: BigCol[] } {
  const daily = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .pluck()
    .get(MARKET_DAILY_LAST_DAY_KEY) as string | null | undefined;
  const key = `${cols[0]}:${cols[cols.length - 1]}:${lastFinal}:${daily ?? ""}`;
  if (memo.day?.key !== key) {
    memo.day = {
      key,
      vol: dayVolCols(db, cols, lastFinal),
      big: dayBigCols(db, cols),
    };
  }
  return memo.day;
}

// ---------------------------------------------------------------- 合起来

interface GridSource {
  cols: number[];
  step: number;
  vol: VolCol[];
  big: BigCol[];
  volSince: number | null;
  bigSince: number | null;
}

export interface HeatSource {
  nowSec: number;
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  priceRef4h: number | null;
  cats: HeatCatCount[];
  /** 默认会显示的全部市场(按总表的先后:快照里的名次,也就是 24h 成交从大到小)。 */
  tiles: HeatTile[];
  hours: GridSource;
  days: GridSource;
}

/** 读库:热力图的块和两档格子的全部列。nowSec 由调用方给,便于测试。 */
export function readHeatSource(
  db: DB,
  nowSec: number,
  memo: HeatMemo = newHeatMemo(),
): HeatSource {
  const board = buildMarketsBoard(db, nowSec, { spark: false });
  const shown = board.rows.filter(isDefaultRow);
  const tiles: HeatTile[] = [];
  for (const r of shown) {
    const tile = tileOfRow(r);
    if (tile) tiles.push(tile);
  }

  // 按小时:最近 48 个过完了的整点小时。
  const lastHour = hourOf(nowSec) - HOUR_SEC;
  const hourCols = Array.from(
    { length: HEATGRID_HOURS },
    (_, i) => lastHour - (HEATGRID_HOURS - 1 - i) * HOUR_SEC,
  );
  const first5m = db
    .prepare("SELECT ts FROM series_market_5m ORDER BY ts LIMIT 1")
    .pluck()
    .get() as number | undefined;
  const firstFlow = db
    .prepare("SELECT ts FROM series_flow_hour ORDER BY ts LIMIT 1")
    .pluck()
    .get() as number | undefined;

  // 按天:最近 30 个 UTC 日,到昨天为止。
  const lastDay = dayOf(nowSec) - DAY_SEC;
  const dayCols = Array.from(
    { length: HEATGRID_DAYS },
    (_, i) => lastDay - (HEATGRID_DAYS - 1 - i) * DAY_SEC,
  );
  const rolled = readInt(db, ROLLED_HOUR_KEY);
  // 卷到了哪一天的最后一个小时:那一天和之前的日线是全天的。
  const lastFinalDay = rolled == null ? null : dayOf(rolled + HOUR_SEC) - DAY_SEC;
  const firstHour = readInt(db, FIRST_HOUR_KEY);
  const firstDaily = db
    .prepare("SELECT day FROM market_daily ORDER BY day LIMIT 1")
    .pluck()
    .get() as string | undefined;

  const hourly = hourByCategory(
    db,
    hourVolCols(db, hourCols, memo),
    hourBigCols(db, hourCols, memo),
    memo,
  );
  const daily = dayGrid(db, dayCols, lastFinalDay, memo);

  return {
    nowSec,
    asOf: board.asOf,
    stale: board.stale,
    partial: board.partial,
    priceRef4h: board.priceRefs["4h"],
    cats: categoryCounts(shown).map((c) => ({
      ...c,
      vol24: Math.round(c.vol24),
    })),
    tiles,
    hours: {
      cols: hourCols,
      step: HOUR_SEC,
      vol: hourly.vol,
      big: hourly.big,
      volSince: first5m == null ? null : Math.ceil(first5m / HOUR_SEC) * HOUR_SEC,
      bigSince: firstFlow ?? null,
    },
    days: {
      cols: dayCols,
      step: DAY_SEC,
      vol: daily.vol,
      big: daily.big,
      volSince: firstHour == null ? null : dayOf(firstHour) + DAY_SEC,
      bigSince: firstDaily == null ? null : daySec(firstDaily),
    },
  };
}

/** 一档格子 → 一个品类(null = 全部)的行:全部品类时一行一个品类,选了品类时一行一个二级品类。 */
export function gridOf(src: GridSource, cat: string | null): HeatGrid {
  const n = src.cols.length;
  const rowKey = (key: string): string | null => {
    const [c, sub] = splitKey(key);
    if (cat == null) return c;
    return c === cat ? sub : null;
  };
  const rows = new Map<string, HeatGridRow>();
  const rowOf = (key: string): HeatGridRow => {
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        vol: src.vol.map((c) => (c.ok ? 0 : null)),
        big: [0, 1, 2].map(() =>
          src.big.map((c) => (c.cover === "none" ? null : 0)),
        ) as HeatGridRow["big"],
      };
      rows.set(key, row);
    }
    return row;
  };
  for (let i = 0; i < n; i++) {
    if (src.vol[i].ok) {
      for (const [key, v] of src.vol[i].by) {
        const rk = rowKey(key);
        if (rk == null) continue;
        const row = rowOf(rk);
        row.vol[i] = (row.vol[i] ?? 0) + Math.round(v);
      }
    }
    if (src.big[i].cover !== "none") {
      for (const [key, b] of src.big[i].by) {
        const rk = rowKey(key);
        if (rk == null) continue;
        const row = rowOf(rk);
        for (let k = 0; k < 3; k++) {
          row.big[k][i] = (row.big[k][i] ?? 0) + Math.round(b[k]);
        }
      }
    }
  }
  const sum = (xs: (number | null)[]): number =>
    xs.reduce<number>((a, x) => a + (x ?? 0), 0);
  const sorted = [...rows.values()].sort(
    (a, b) =>
      sum(b.vol) - sum(a.vol) ||
      sum(b.big[0]) - sum(a.big[0]) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  let out = sorted;
  if (sorted.length > HEATGRID_ROWS) {
    const keep = sorted.slice(0, HEATGRID_ROWS - 1);
    const fold = sorted.slice(HEATGRID_ROWS - 1);
    const add = (xs: (number | null)[][]): (number | null)[] =>
      Array.from({ length: n }, (_, i) =>
        xs.every((x) => x[i] == null)
          ? null
          : xs.reduce<number>((a, x) => a + (x[i] ?? 0), 0),
      );
    keep.push({
      key: HEATGRID_REST,
      rest: fold.length,
      vol: add(fold.map((r) => r.vol)),
      big: [0, 1, 2].map((k) =>
        add(fold.map((r) => r.big[k])),
      ) as HeatGridRow["big"],
    });
    out = keep;
  }
  return {
    cols: src.cols,
    step: src.step,
    volOk: src.vol.map((c) => c.ok),
    bigCover: src.big.map((c) => c.cover),
    bigFrom: src.big.map((c) => c.from),
    volSince: src.volSince,
    bigSince: src.bigSince,
    rows: out,
  };
}

/** 一个品类(null = 全部)的那一份响应。 */
export function heatPageOf(src: HeatSource, cat: string | null): HeatPage {
  const picked = pickTiles(src.tiles, cat);
  const hours = gridOf(src.hours, cat);
  const days = gridOf(src.days, cat);
  const known =
    cat == null ||
    picked.total > 0 ||
    hours.rows.length > 0 ||
    days.rows.length > 0;
  return {
    nowSec: src.nowSec,
    asOf: src.asOf,
    stale: src.stale,
    partial: src.partial,
    priceRef4h: src.priceRef4h,
    cat,
    known,
    cats: src.cats,
    tiles: picked.tiles,
    tileTotal: picked.total,
    hours,
    days,
  };
}
