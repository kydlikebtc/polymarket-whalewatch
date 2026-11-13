import type { DB } from "./db";

// 行情序列的卷线和清理(Coinglass 方向第一期,2026-11-10)。
//
// 跟在每一轮全市场快照(lib/marketSnapshot.ts)后面跑,做四件事:
//
//   1. 把已经过完的整点小时从 series_market_5m 卷进 series_market_1h(每个市场一行:
//      价格的开高低收、累计成交、流动性、价差、这一小时有几个读数),再把碰到的市场
//      当天那一行 series_market_1d 重算一遍。都是按主键覆盖,重跑不出两份。顺手记下这一
//      小时的全站成交(series_vol_1h:每个市场这一小时的累计成交减上一小时的,加起来;
//      图表化 V6)。这张表上线之前卷好的小时,第一次跑时从小时线一次补算。
//   2. 每个整点拍一张分品类合计(series_cat_1h),「跟昨天这个时候比」读它。
//   3. 清理:5 分钟读数留 14 天,小时线留 400 天,每轮的流水留 90 天。日线、分品类、
//      全站读数很小,一直留。
//   4. 清理一律分批:5 分钟读数每次从头上删一小时的量(一段连续的页);小时线按市场
//      聚簇,删旧行只能一个市场一个市场地删,所以用游标每小时走一段,两天走完一圈。
//
// 卷线不问上游,只读本地表。一小时最多 1,000 个市场,分 250 个一批写,批与批之间让出
// 事件循环(引擎和网站在同一个进程里)。

export const HOUR_SEC = 3600;
export const DAY_SEC = 86_400;
export const SERIES_5M_KEEP_DAYS = 14;
export const SERIES_1H_KEEP_DAYS = 400;
export const SWEEP_LOG_KEEP_DAYS = 90;
/** 一次最多补卷几个小时(引擎停过之后追进度用;平时每小时只有一个)。 */
export const ROLLUP_MAX_HOURS_PER_PASS = 6;
/** 整点之后这么久以内读到的完整一轮,才算「整点那一张」分品类合计。 */
export const CAT_SNAPSHOT_WITHIN_SEC = 900;
/** 小时线的清理游标多少小时走完一圈。 */
export const PRUNE_1H_CYCLE_HOURS = 48;
const PRUNE_1H_MIN_BATCH = 300;
const WRITE_CHUNK = 250;

/** config 表里的三个键:卷到了哪个小时、第一个卷过的小时、小时线清理游标。 */
export const ROLLED_HOUR_KEY = "series_rolled_hour";
export const FIRST_HOUR_KEY = "series_first_hour";
export const PRUNE_CURSOR_KEY = "series_prune_cursor";
/** config 表里记着 series_vol_1h 从小时线补算过了(只补一次)。 */
export const VOL_BACKFILL_KEY = "series_vol_backfilled";

export const hourOf = (sec: number): number =>
  Math.floor(sec / HOUR_SEC) * HOUR_SEC;
export const dayOf = (sec: number): number =>
  Math.floor(sec / DAY_SEC) * DAY_SEC;

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

function writeInt(db: DB, key: string, value: number): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    String(value),
  );
}

// ---------------------------------------------------------------- 一小时

/** series_market_5m 的一行。 */
export interface SeriesPoint {
  ts: number;
  id: number;
  price: number | null;
  spread: number | null;
  liq: number | null;
  vol: number | null;
}

/** 一个桶(小时或天)里一个市场的汇总。价格、价差是万分之一的整数,金额是整美元。 */
export interface SeriesBar {
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  /** 累计成交:桶里最后一个读数。 */
  vol: number | null;
  liq: number | null;
  spread: number | null;
  /** 桶里有几个 5 分钟读数。 */
  n: number;
}

/** 按时间排好的 5 分钟读数 → 每个市场一根小时线。 */
export function aggregateHour(points: SeriesPoint[]): Map<number, SeriesBar> {
  const out = new Map<number, SeriesBar>();
  for (const p of points) {
    let bar = out.get(p.id);
    if (!bar) {
      bar = {
        o: null,
        h: null,
        l: null,
        c: null,
        vol: null,
        liq: null,
        spread: null,
        n: 0,
      };
      out.set(p.id, bar);
    }
    bar.n++;
    if (p.price != null) {
      if (bar.o == null) bar.o = p.price;
      bar.h = bar.h == null ? p.price : Math.max(bar.h, p.price);
      bar.l = bar.l == null ? p.price : Math.min(bar.l, p.price);
      bar.c = p.price;
    }
    if (p.vol != null) bar.vol = p.vol;
    if (p.liq != null) bar.liq = p.liq;
    if (p.spread != null) bar.spread = p.spread;
  }
  return out;
}

/** 一个市场一天里的小时线(按时间排好)→ 那一天的日线;oi 取当天最后一个读数。 */
export function aggregateDay(
  hours: (SeriesBar & { oi: number | null })[],
): SeriesBar & { oi: number | null } {
  const day: SeriesBar & { oi: number | null } = {
    o: null,
    h: null,
    l: null,
    c: null,
    vol: null,
    liq: null,
    spread: null,
    oi: null,
    n: 0,
  };
  for (const x of hours) {
    day.n += x.n;
    if (x.o != null && day.o == null) day.o = x.o;
    if (x.h != null) day.h = day.h == null ? x.h : Math.max(day.h, x.h);
    if (x.l != null) day.l = day.l == null ? x.l : Math.min(day.l, x.l);
    if (x.c != null) day.c = x.c;
    if (x.vol != null) day.vol = x.vol;
    if (x.liq != null) day.liq = x.liq;
    if (x.spread != null) day.spread = x.spread;
    if (x.oi != null) day.oi = x.oi;
  }
  return day;
}

/**
 * 把 [hour, hour + 1h) 的 5 分钟读数卷成小时线,并重算碰到的市场当天的日线。回卷了几个
 * 市场。小时线的 oi 列不碰(那是另一条循环写的),日线的 oi 从小时线里取。
 *
 * 写完记下这一小时的全站成交(series_vol_1h):有累计成交读数的市场逐个减上一小时那根
 * 小时线的累计成交。上一小时没有、或者累计成交往回走了(上游改过数)的市场不算进去,
 * 只记个数(listed 和 markets 的差)。
 */
async function rollHour(
  db: DB,
  hour: number,
  pause: () => Promise<void>,
): Promise<number> {
  const points = db
    .prepare(
      `SELECT ts, market_id AS id, price, spread, liq, vol
         FROM series_market_5m WHERE ts >= ? AND ts < ? ORDER BY ts, market_id`,
    )
    .all(hour, hour + HOUR_SEC) as SeriesPoint[];
  // 按市场 id 排着写:小时线、日线都按市场聚簇,挨着的 id 落在挨着的页上。
  const bars = [...aggregateHour(points)].sort((a, b) => a[0] - b[0]);
  const day = dayOf(hour);

  const upsertHour = db.prepare(
    `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(market_id, ts) DO UPDATE SET
       o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c,
       vol = excluded.vol, liq = excluded.liq, spread = excluded.spread, n = excluded.n`,
  );
  const dayHours = db.prepare(
    `SELECT o, h, l, c, vol, liq, spread, oi, n FROM series_market_1h
      WHERE market_id = ? AND ts >= ? AND ts < ? ORDER BY ts`,
  );
  const upsertDay = db.prepare(
    `INSERT INTO series_market_1d (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(market_id, ts) DO UPDATE SET
       o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c,
       vol = excluded.vol, liq = excluded.liq, spread = excluded.spread,
       oi = excluded.oi, n = excluded.n`,
  );
  const prevVol = db.prepare(
    "SELECT vol FROM series_market_1h WHERE market_id = ? AND ts = ?",
  );
  const site = { vol: 0, markets: 0, listed: 0 };
  const write = db.transaction((from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const [id, b] = bars[i];
      if (b.vol != null) {
        site.listed++;
        const p = prevVol.get(id, hour - HOUR_SEC) as
          | { vol: number | null }
          | undefined;
        if (p?.vol != null && b.vol >= p.vol) {
          site.vol += b.vol - p.vol;
          site.markets++;
        }
      }
      upsertHour.run(id, hour, b.o, b.h, b.l, b.c, b.vol, b.liq, b.spread, b.n);
      const d = aggregateDay(
        dayHours.all(id, day, day + DAY_SEC) as (SeriesBar & {
          oi: number | null;
        })[],
      );
      upsertDay.run(
        id,
        day,
        d.o,
        d.h,
        d.l,
        d.c,
        d.vol,
        d.liq,
        d.spread,
        d.oi,
        d.n,
      );
    }
  });
  for (let i = 0; i < bars.length; i += WRITE_CHUNK) {
    write(i, Math.min(i + WRITE_CHUNK, bars.length));
    await pause();
  }
  db.prepare(
    "INSERT OR REPLACE INTO series_vol_1h (ts, vol, markets, listed) VALUES (?, ?, ?, ?)",
  ).run(hour, Math.round(site.vol), site.markets, site.listed);
  return bars.length;
}

/**
 * series_vol_1h 上线之前就卷好的小时:从小时线一次补算,口径和 rollHour 里的一样。已经有
 * 的小时不碰。小时线按市场聚簇,按小时合计是一次全表扫描(配上一小时那根是主键查找);
 * 上线时表里只有几天的小时线,几十万行以内,所以一次做完,config 记一笔,以后不再跑。
 * 补了几个小时。
 */
function backfillHourlyVolume(db: DB): number {
  return db
    .prepare(
      `INSERT OR IGNORE INTO series_vol_1h (ts, vol, markets, listed)
       SELECT b.ts,
              COALESCE(SUM(CASE WHEN p.vol IS NOT NULL AND b.vol >= p.vol
                                THEN b.vol - p.vol END), 0),
              SUM(CASE WHEN p.vol IS NOT NULL AND b.vol >= p.vol THEN 1 ELSE 0 END),
              COUNT(*)
         FROM series_market_1h b
         LEFT JOIN series_market_1h p
           ON p.market_id = b.market_id AND p.ts = b.ts - ${HOUR_SEC}
        WHERE b.vol IS NOT NULL
        GROUP BY b.ts`,
    )
    .run().changes;
}

/** 下一个该卷的小时:上次卷到的那个之后、有 5 分钟读数的第一个小时;没有就是 null。 */
function nextHourToRoll(db: DB): number | null {
  const rolled = readInt(db, ROLLED_HOUR_KEY);
  const from = rolled == null ? 0 : rolled + HOUR_SEC;
  const row = db
    .prepare("SELECT MIN(ts) AS t FROM series_market_5m WHERE ts >= ?")
    .get(from) as { t: number | null };
  return row.t == null ? null : hourOf(row.t);
}

// ---------------------------------------------------------------- 分品类合计

/** market_latest 里算分品类合计要的那几列。 */
export interface LatestForCat {
  category: string | null;
  subcategory: string | null;
  eventSlug: string | null;
  vol24: number | null;
  liq: number | null;
  eventOi: number | null;
}

/** 一个品类(一级 + 二级)在某个整点的合计。金额是美元(没取整)。 */
export interface CategoryTotal {
  category: string;
  subcategory: string;
  markets: number;
  events: number;
  vol24: number | null;
  liq: number | null;
  /** 事件未平仓量之和,同一个事件只算一次;一个都没有读数就是 null。 */
  oi: number | null;
}

/** 总表的行 → 分品类合计。没有分类的市场归在 category = ''。 */
export function categoryTotals(rows: LatestForCat[]): CategoryTotal[] {
  interface Acc {
    category: string;
    subcategory: string;
    markets: number;
    /** 事件 → 它的未平仓量(没读数是 null)。 */
    events: Map<string, number | null>;
    vol24: number | null;
    liq: number | null;
  }
  const accs = new Map<string, Acc>();
  for (const r of rows) {
    const category = r.category ?? "";
    const subcategory = category === "" ? "" : (r.subcategory ?? "");
    const key = `${category}\u0000${subcategory}`;
    let a = accs.get(key);
    if (!a) {
      a = {
        category,
        subcategory,
        markets: 0,
        events: new Map(),
        vol24: null,
        liq: null,
      };
      accs.set(key, a);
    }
    a.markets++;
    if (r.vol24 != null) a.vol24 = (a.vol24 ?? 0) + r.vol24;
    if (r.liq != null) a.liq = (a.liq ?? 0) + r.liq;
    if (r.eventSlug && a.events.get(r.eventSlug) == null) {
      a.events.set(r.eventSlug, r.eventOi ?? null);
    }
  }
  return [...accs.values()].map((a) => {
    let oi: number | null = null;
    for (const v of a.events.values()) {
      if (v != null) oi = (oi ?? 0) + v;
    }
    return {
      category: a.category,
      subcategory: a.subcategory,
      markets: a.markets,
      events: a.events.size,
      vol24: a.vol24,
      liq: a.liq,
      oi,
    };
  });
}

/**
 * 这个整点的分品类合计还没拍,而且最近一轮完整的快照就落在整点之后 15 分钟内,就拍一张:
 * 读的是那一轮见到的市场(market_latest)。错过了(那段时间一轮完整的都没有,或者引擎
 * 那会儿停着)就空着这个整点,不拿晚了的读数补。回写了几行。
 */
function snapshotCategories(db: DB, nowSec: number): number {
  const hour = hourOf(nowSec);
  const have = db
    .prepare("SELECT 1 FROM series_cat_1h WHERE ts = ? LIMIT 1")
    .get(hour);
  if (have) return 0;
  const sweep = db
    .prepare(
      "SELECT ts FROM series_sweep WHERE complete = 1 ORDER BY ts DESC LIMIT 1",
    )
    .get() as { ts: number } | undefined;
  if (!sweep || sweep.ts < hour || sweep.ts >= hour + CAT_SNAPSHOT_WITHIN_SEC) {
    return 0;
  }
  // 那一轮写下的行 seen_at 都不早于它的格子,更早的轮次写下的都比它早。
  const rows = db
    .prepare(
      `SELECT category, subcategory, event_slug AS eventSlug, vol24, liq,
              event_oi AS eventOi
         FROM market_latest WHERE seen_at >= ?`,
    )
    .all(sweep.ts) as LatestForCat[];
  const totals = categoryTotals(rows);
  const ins = db.prepare(
    `INSERT OR REPLACE INTO series_cat_1h
       (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const round = (v: number | null): number | null =>
    v == null ? null : Math.round(v);
  db.transaction(() => {
    for (const t of totals) {
      ins.run(
        hour,
        t.category,
        t.subcategory,
        t.markets,
        t.events,
        round(t.vol24),
        round(t.liq),
        round(t.oi),
      );
    }
  })();
  return totals.length;
}

// ---------------------------------------------------------------- 清理

/**
 * 5 分钟读数:比 14 天还旧、而且已经卷过的,从头上删,一次最多一个整点小时的量。
 * 每 5 分钟跑一次,所以落下再多也是 12 倍速追回来。
 */
function prune5m(db: DB, nowSec: number): number {
  const rolled = readInt(db, ROLLED_HOUR_KEY);
  if (rolled == null) return 0;
  const cutoff = Math.min(
    nowSec - SERIES_5M_KEEP_DAYS * DAY_SEC,
    rolled + HOUR_SEC,
  );
  const oldest = (
    db.prepare("SELECT MIN(ts) AS t FROM series_market_5m").get() as {
      t: number | null;
    }
  ).t;
  if (oldest == null || oldest >= cutoff) return 0;
  const upTo = Math.min(cutoff, hourOf(oldest) + HOUR_SEC);
  return db.prepare("DELETE FROM series_market_5m WHERE ts < ?").run(upTo)
    .changes;
}

/**
 * 小时线:比 400 天还旧的行。表按市场聚簇,旧行散在每个市场那一段的开头,所以按市场 id
 * 一段一段地走(游标记在 config 里),每次走全部市场的 1/48,两天一圈。第一根小时线还
 * 没满 400 天之前什么都不查。
 */
async function prune1h(
  db: DB,
  nowSec: number,
  pause: () => Promise<void>,
): Promise<number> {
  const cutoff = nowSec - SERIES_1H_KEEP_DAYS * DAY_SEC;
  const first = readInt(db, FIRST_HOUR_KEY);
  if (first == null || first >= cutoff) return 0;
  const maxId =
    (
      db.prepare("SELECT MAX(id) AS m FROM series_market").get() as {
        m: number | null;
      }
    ).m ?? 0;
  if (maxId === 0) return 0;
  const batch = Math.max(
    PRUNE_1H_MIN_BATCH,
    Math.ceil(maxId / PRUNE_1H_CYCLE_HOURS),
  );
  let cursor = readInt(db, PRUNE_CURSOR_KEY) ?? 0;
  if (cursor >= maxId || cursor < 0) cursor = 0;
  const end = Math.min(maxId, cursor + batch);
  const del = db.prepare(
    "DELETE FROM series_market_1h WHERE market_id = ? AND ts < ?",
  );
  const run = db.transaction((from: number, to: number): number => {
    let n = 0;
    for (let id = from; id <= to; id++) n += del.run(id, cutoff).changes;
    return n;
  });
  let removed = 0;
  for (let from = cursor + 1; from <= end; from += 500) {
    removed += run(from, Math.min(end, from + 499));
    await pause();
  }
  writeInt(db, PRUNE_CURSOR_KEY, end);
  return removed;
}

// ---------------------------------------------------------------- 一轮

export interface RollupDeps {
  nowSec?: () => number;
  /** 批与批之间让出事件循环;默认 setImmediate。 */
  pause?: () => Promise<void>;
  maxHours?: number;
}

export interface RollupResult {
  /** 这次卷了哪几个小时(开始时刻)。 */
  hours: number[];
  /** 写了多少根小时线。 */
  bars: number;
  /** series_vol_1h 第一次从小时线补算了几个小时(只有那一轮不是 0)。 */
  volBackfilled: number;
  /** 这次拍的分品类合计有几行(没拍是 0)。 */
  categories: number;
  pruned5m: number;
  pruned1h: number;
  prunedSweeps: number;
}

/**
 * 卷线、拍分品类合计、清理,各做各的:一步出错不拦后面的步,错误往上抛最后一条
 * (引擎循环会记日志,下一轮接着做 —— 每一步都能重跑)。
 */
export async function runSeriesRollup(
  db: DB,
  deps: RollupDeps = {},
): Promise<RollupResult> {
  const now = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const pause = deps.pause ?? yieldToLoop;
  const maxHours = deps.maxHours ?? ROLLUP_MAX_HOURS_PER_PASS;
  const curHour = hourOf(now);
  const result: RollupResult = {
    hours: [],
    bars: 0,
    volBackfilled: 0,
    categories: 0,
    pruned5m: 0,
    pruned1h: 0,
    prunedSweeps: 0,
  };
  let failure: unknown = null;

  try {
    if (readInt(db, VOL_BACKFILL_KEY) == null) {
      result.volBackfilled = backfillHourlyVolume(db);
      writeInt(db, VOL_BACKFILL_KEY, 1);
    }
  } catch (e) {
    failure = e;
  }

  try {
    let next = nextHourToRoll(db);
    while (next != null && next < curHour && result.hours.length < maxHours) {
      result.bars += await rollHour(db, next, pause);
      writeInt(db, ROLLED_HOUR_KEY, next);
      if (readInt(db, FIRST_HOUR_KEY) == null) {
        writeInt(db, FIRST_HOUR_KEY, next);
      }
      result.hours.push(next);
      next = nextHourToRoll(db);
    }
  } catch (e) {
    failure = e;
  }

  try {
    result.categories = snapshotCategories(db, now);
  } catch (e) {
    failure = e;
  }

  try {
    result.pruned5m = prune5m(db, now);
    // 小时线和流水的清理一小时做一次就够:挂在卷出了新小时的那一轮上。
    if (result.hours.length > 0) {
      result.pruned1h = await prune1h(db, now, pause);
      result.prunedSweeps = db
        .prepare("DELETE FROM series_sweep WHERE ts < ?")
        .run(now - SWEEP_LOG_KEEP_DAYS * DAY_SEC).changes;
    }
  } catch (e) {
    failure = e;
  }

  if (failure) throw failure;
  return result;
}

/** 引擎日志里的一行;这一轮什么都没做就是 null(不刷屏)。 */
export function rollupLogLine(r: RollupResult): string | null {
  const parts: string[] = [];
  if (r.hours.length > 0) {
    const at = (h: number) => new Date(h * 1000).toISOString().slice(0, 13);
    const span =
      r.hours.length === 1
        ? `${at(r.hours[0])}h`
        : `${at(r.hours[0])}h … ${at(r.hours[r.hours.length - 1])}h`;
    parts.push(`rolled ${span} (${r.bars} bars)`);
  }
  if (r.volBackfilled > 0) {
    parts.push(`backfilled ${r.volBackfilled} hourly site-volume rows`);
  }
  if (r.categories > 0) parts.push(`${r.categories} category rows`);
  const pruned = r.pruned5m + r.pruned1h + r.prunedSweeps;
  if (pruned > 0) {
    parts.push(
      `pruned ${r.pruned5m} five-minute / ${r.pruned1h} hourly / ${r.prunedSweeps} sweep-log rows`,
    );
  }
  return parts.length > 0 ? `[series] ${parts.join(" · ")}` : null;
}
