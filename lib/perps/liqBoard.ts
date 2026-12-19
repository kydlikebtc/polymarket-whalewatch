import type { DB } from "../db";
import { getPerpsLiqAlerts } from "./liqSwitch";
import { hourOf } from "./store";
import { readTradesCursor, readTradesRun, type PerpsTradeSide } from "./trades";

// 永续爆仓页（Z6，/perps/liquidations）和品种页「实际爆仓（近 24 小时）」只读这里。全部本地，零上游。
//
// 数来自 Z5 的三张表（lib/perps/trades.ts）：perps_trade_hour 的多空爆仓额画柱（每小时一根，页面再按 4 小时、
// 24 小时合并），perps_liquidations 出近 24 小时 / 7 天的合计、各品种排行和最新爆仓，perps_big_trades 出大额成交。
// 上游只给保险基金接管（backstop）的成交打爆仓标记，所以这里每个爆仓数都是下限，页面照这样写。
//
// 「没读到」和 0 分开：
// - 全站柱：本站第一次读到成交的那个小时（since）以前不画；since 以后某一小时一个品种的汇总行都没有 = 那一小时本站
//   没读到（最忙的 BTC 每分钟都有成交，读了就一定有行），是 null；有行但没有爆仓是 0。当前这一小时没走完、或者还有
//   没落后的品种没读到这一小时的末尾（慢档 10 分钟读一次），标 partial：数是下限。
// - 品种：这个品种第一次有成交的那个小时以前是 null；以后到最近一次读成功为止，没有行 = 那一小时没有成交，是 0；
//   最近一次读成功以后的小时是 null（没读到），读到一半的那个小时标 partial。
// 还没读过任何成交时 since 是 null，页面写「还没有记录」，不写 0。

export const PERPS_LIQ_DAYS = 7;
export const PERPS_LIQ_LATEST = 50;
/** 品种页最新爆仓列几笔。 */
export const PERPS_LIQ_INSTRUMENT_LATEST = 10;
export const PERPS_BIG_PAGE = 100;
/** 大额成交最多翻到第几页（0 起算）。 */
export const PERPS_BIG_MAX_PAGE = 49;
/** 大额成交最小金额的几档（表里只存 ≥ $50,000 的）。 */
export const PERPS_BIG_MIN_USD = [50_000, 100_000, 250_000, 1_000_000] as const;
export const PERPS_LIQ_WINDOWS = [24, 168] as const;
export type PerpsLiqWindow = (typeof PERPS_LIQ_WINDOWS)[number];
/** 一个品种多久没读成功算采集慢了（慢档 10 分钟读一次，留 5 分钟余量）。 */
export const PERPS_LIQ_LAG_SEC = 900;

export interface PerpsLiqFilter {
  /** 大额成交只看这个品种（slug）。 */
  instrument: string | null;
  /** 大额成交的主动方。 */
  side: PerpsTradeSide | null;
  minUsd: number;
  hours: PerpsLiqWindow;
  page: number;
}

export function parsePerpsLiqFilter(q: URLSearchParams): PerpsLiqFilter {
  const inst = q.get("instrument")?.toLowerCase() ?? "";
  const side = q.get("side");
  const min = Number(q.get("min"));
  const hours = Number(q.get("window"));
  const page = Number(q.get("page"));
  return {
    instrument: /^[a-z0-9._-]{1,40}$/.test(inst) ? inst : null,
    side: side === "long" || side === "short" ? side : null,
    minUsd: (PERPS_BIG_MIN_USD as readonly number[]).includes(min)
      ? min
      : PERPS_BIG_MIN_USD[0],
    hours: hours === 168 ? 168 : 24,
    page:
      Number.isInteger(page) && page > 0
        ? Math.min(page, PERPS_BIG_MAX_PAGE)
        : 0,
  };
}

export function perpsLiqKey(f: PerpsLiqFilter): string {
  return [f.instrument ?? "", f.side ?? "", f.minUsd, f.hours, f.page].join(
    "|",
  );
}

export interface PerpsLiqHour {
  /** 这一小时的开头（秒）。 */
  hour: number;
  /** 多头、空头被强平的名义额（美元）；这一小时本站没读到是 null。 */
  longUsd: number | null;
  shortUsd: number | null;
  count: number | null;
  /** 当前这一小时没走完，或者这一小时还没读全：数是下限。 */
  partial: boolean;
}

export interface PerpsLiqTotals {
  longUsd: number;
  shortUsd: number;
  count: number;
  /** 最大一笔；一笔都没有是 null。 */
  largestUsd: number | null;
}

export interface PerpsLiqRankRow {
  slug: string;
  display: string;
  longUsd: number;
  shortUsd: number;
  count: number;
  largestUsd: number;
  lastTs: number;
}

export interface PerpsLiqRow {
  tradeId: number;
  ts: number;
  slug: string;
  display: string;
  /** 被强平的一方（按成交价对标记价）。 */
  liqSide: PerpsTradeSide;
  /** 成交行原样的主动方。 */
  side: PerpsTradeSide;
  price: number;
  mark: number | null;
  quantity: number;
  notional: number;
}

export interface PerpsBigRow {
  tradeId: number;
  ts: number;
  slug: string;
  display: string;
  /** 主动方：long = 主动买入，short = 主动卖出。 */
  side: PerpsTradeSide;
  price: number;
  quantity: number;
  notional: number;
  /** 上游标了爆仓。 */
  liq: boolean;
}

export interface PerpsLagRow {
  slug: string;
  display: string;
  /** 最近一次读成功的时刻；没读过是 null。 */
  readAt: number | null;
}

export interface PerpsLiqView {
  updatedAt: number;
  filter: PerpsLiqFilter;
  /** 本站第一次读到成交的那个小时；还没读过是 null。 */
  since: number | null;
  /** 近 7 天（不早于 since）每小时一个，从旧到新。 */
  hours: PerpsLiqHour[];
  /** 近 24 小时、近 7 天（按成交时刻滚动）。 */
  day: PerpsLiqTotals;
  week: PerpsLiqTotals;
  /** 近 24 小时有爆仓的品种，按合计从大到小。 */
  ranking: PerpsLiqRankRow[];
  latest: PerpsLiqRow[];
  big: { matched: number; usd: number; rows: PerpsBigRow[] };
  instruments: { slug: string; display: string }[];
  /** 该读、却超过 15 分钟没读成功的品种（成交那条循环跑满 15 分钟以后才判）。 */
  lagging: PerpsLagRow[];
  /** 成交那条循环最近一次读成功的时刻。 */
  lastReadAt: number | null;
  /** 爆仓提醒（Z7，站点开关 perps_liq_alerts）开没开：只是告诉页面写哪句话，页面本身不推任何东西。 */
  pushOpen: boolean;
}

/** 品种页路径段：symbol 小写（和 board.ts 的 perpsSlug 一样；board.ts 要读这里，这里不反过来引它）。 */
export const liqSlug = (symbol: string): string => symbol.trim().toLowerCase();

interface InstRow {
  instrument_id: number;
  symbol: string;
  display_symbol: string | null;
  settled: number | null;
  opens_at: number | null;
}

function instruments(db: DB): Map<number, InstRow> {
  const rows = db
    .prepare(
      "SELECT instrument_id, symbol, display_symbol, settled, opens_at FROM perps_instruments",
    )
    .all() as InstRow[];
  return new Map(rows.map((r) => [r.instrument_id, r]));
}

const nameOf = (insts: Map<number, InstRow>, id: number) => {
  const r = insts.get(id);
  return {
    slug: r ? liqSlug(r.symbol) : String(id),
    display: r ? (r.display_symbol ?? r.symbol) : `#${id}`,
  };
};

const side = (v: string): PerpsTradeSide => (v === "short" ? "short" : "long");

function totals(
  db: DB,
  fromSec: number,
  instrumentId: number | null,
): PerpsLiqTotals {
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN liq_side = 'long' THEN notional END), 0) AS l,
              COALESCE(SUM(CASE WHEN liq_side = 'short' THEN notional END), 0) AS s,
              COUNT(*) AS n, MAX(notional) AS mx
         FROM perps_liquidations WHERE ts >= ?${instrumentId != null ? " AND instrument_id = ?" : ""}`,
    )
    .get(...(instrumentId != null ? [fromSec, instrumentId] : [fromSec])) as {
    l: number;
    s: number;
    n: number;
    mx: number | null;
  };
  return { longUsd: r.l, shortUsd: r.s, count: r.n, largestUsd: r.mx };
}

interface LiqDbRow {
  trade_id: number;
  instrument_id: number;
  ts: number;
  side: string;
  liq_side: string;
  price: number;
  quantity: number;
  notional: number;
  mark: number | null;
}

function liqRows(
  db: DB,
  insts: Map<number, InstRow>,
  limit: number,
  instrumentId: number | null,
  fromSec = 0,
): PerpsLiqRow[] {
  const rows = db
    .prepare(
      `SELECT trade_id, instrument_id, ts, side, liq_side, price, quantity, notional, mark
         FROM perps_liquidations WHERE ts >= ?${instrumentId != null ? " AND instrument_id = ?" : ""}
        ORDER BY ts_ms DESC, trade_id DESC LIMIT ?`,
    )
    .all(
      ...(instrumentId != null
        ? [fromSec, instrumentId, limit]
        : [fromSec, limit]),
    ) as LiqDbRow[];
  return rows.map((r) => ({
    tradeId: r.trade_id,
    ts: r.ts,
    ...nameOf(insts, r.instrument_id),
    liqSide: side(r.liq_side),
    side: side(r.side),
    price: r.price,
    mark: r.mark,
    quantity: r.quantity,
    notional: r.notional,
  }));
}

/**
 * 近 n 小时每小时一个（含当前这一小时），从旧到新，不早于 since。instrumentId 为 null 时是全站：since 以后没有任何
 * 汇总行的小时是 null（没读到）；给了品种时，readThrough 以前没有行就是 0（那一小时这个品种没有成交），以后是 null。
 * readThrough（读到了哪一刻；全站是没落后的品种里最早的那个）落在这一小时里或者更早，这一小时标 partial。
 */
function hourBars(
  db: DB,
  nowSec: number,
  n: number,
  since: number | null,
  instrumentId: number | null,
  readThrough: number | null,
): PerpsLiqHour[] {
  if (since == null) return [];
  const last = hourOf(nowSec);
  const first = Math.max(since, last - (n - 1) * 3600);
  const rows = db
    .prepare(
      `SELECT hour, SUM(liq_long_usd) AS l, SUM(liq_short_usd) AS s, SUM(liq_count) AS c
         FROM perps_trade_hour WHERE hour >= ? AND hour <= ?${instrumentId != null ? " AND instrument_id = ?" : ""}
        GROUP BY hour`,
    )
    .all(
      ...(instrumentId != null ? [first, last, instrumentId] : [first, last]),
    ) as { hour: number; l: number; s: number; c: number }[];
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  const out: PerpsLiqHour[] = [];
  for (let h = first; h <= last; h += 3600) {
    const r = byHour.get(h);
    const zero = instrumentId != null && readThrough != null && h < readThrough;
    out.push({
      hour: h,
      longUsd: r ? r.l : zero ? 0 : null,
      shortUsd: r ? r.s : zero ? 0 : null,
      count: r ? r.c : zero ? 0 : null,
      partial: h === last || (readThrough != null && h + 3600 > readThrough),
    });
  }
  return out;
}

function firstHour(db: DB, instrumentId: number | null): number | null {
  const r = db
    .prepare(
      `SELECT MIN(hour) AS h FROM perps_trade_hour${instrumentId != null ? " WHERE instrument_id = ?" : ""}`,
    )
    .get(...(instrumentId != null ? [instrumentId] : [])) as {
    h: number | null;
  };
  return r.h ?? null;
}

/** 爆仓页一次要的全部。 */
export function readPerpsLiquidations(
  db: DB,
  nowSec: number,
  filter: PerpsLiqFilter,
): PerpsLiqView {
  const insts = instruments(db);
  const since = firstHour(db, null);
  const run = readTradesRun(db);
  const cursor = readTradesCursor(db);
  const readAtOf = (id: number) => cursor[String(id)]?.readAt || null;

  // 采集慢了的品种：没下架、已经开盘、读成功的时刻（没读过时是开盘的时刻）离现在超过 15 分钟（循环跑满 15 分钟以后
  // 才判）。没落后的品种里最早的读成功时刻，就是全站柱读全了的地方。
  const live = [...insts.values()].filter(
    (r) => r.settled !== 1 && (r.opens_at == null || r.opens_at <= nowSec),
  );
  const judged =
    since != null && since <= nowSec - PERPS_LIQ_LAG_SEC && run != null;
  // 刚开盘还没轮到读的品种从开盘那一刻算。
  const lagging = judged
    ? live
        .filter((r) => {
          const ref = readAtOf(r.instrument_id) ?? r.opens_at;
          return ref == null || ref < nowSec - PERPS_LIQ_LAG_SEC;
        })
        .map((r) => ({
          ...nameOf(insts, r.instrument_id),
          readAt: readAtOf(r.instrument_id),
        }))
        .sort((a, b) => a.display.localeCompare(b.display))
    : [];
  const fresh = live
    .map((r) => readAtOf(r.instrument_id))
    .filter((t): t is number => t != null && t >= nowSec - PERPS_LIQ_LAG_SEC);
  const readThrough = fresh.length > 0 ? Math.min(...fresh) : null;
  const hours = hourBars(
    db,
    nowSec,
    PERPS_LIQ_DAYS * 24,
    since,
    null,
    readThrough,
  );

  const ranking = (
    db
      .prepare(
        `SELECT instrument_id,
                COALESCE(SUM(CASE WHEN liq_side = 'long' THEN notional END), 0) AS l,
                COALESCE(SUM(CASE WHEN liq_side = 'short' THEN notional END), 0) AS s,
                COUNT(*) AS n, MAX(notional) AS mx, MAX(ts) AS last
           FROM perps_liquidations WHERE ts >= ? GROUP BY instrument_id`,
      )
      .all(nowSec - 86_400) as {
      instrument_id: number;
      l: number;
      s: number;
      n: number;
      mx: number;
      last: number;
    }[]
  )
    .map(
      (r): PerpsLiqRankRow => ({
        ...nameOf(insts, r.instrument_id),
        longUsd: r.l,
        shortUsd: r.s,
        count: r.n,
        largestUsd: r.mx,
        lastTs: r.last,
      }),
    )
    .sort(
      (a, b) =>
        b.longUsd + b.shortUsd - (a.longUsd + a.shortUsd) ||
        b.count - a.count ||
        a.display.localeCompare(b.display),
    );

  // 大额成交：品种、主动方、最小金额、时间窗。
  const pick = filter.instrument
    ? [...insts.values()].find((r) => liqSlug(r.symbol) === filter.instrument)
    : null;
  const where = ["ts >= ?", "notional >= ?"];
  const args: number[] = [nowSec - filter.hours * 3600, filter.minUsd];
  if (filter.instrument) {
    where.push("instrument_id = ?");
    args.push(pick ? pick.instrument_id : -1);
  }
  const sideSql = filter.side ? " AND side = ?" : "";
  const sideArgs = filter.side ? [filter.side] : [];
  const sum = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(notional), 0) AS usd FROM perps_big_trades
        WHERE ${where.join(" AND ")}${sideSql}`,
    )
    .get(...args, ...sideArgs) as { n: number; usd: number };
  const bigRows = (
    db
      .prepare(
        `SELECT trade_id, instrument_id, ts, side, price, quantity, notional, liq FROM perps_big_trades
          WHERE ${where.join(" AND ")}${sideSql}
          ORDER BY ts_ms DESC, trade_id DESC LIMIT ? OFFSET ?`,
      )
      .all(
        ...args,
        ...sideArgs,
        PERPS_BIG_PAGE,
        filter.page * PERPS_BIG_PAGE,
      ) as {
      trade_id: number;
      instrument_id: number;
      ts: number;
      side: string;
      price: number;
      quantity: number;
      notional: number;
      liq: number;
    }[]
  ).map(
    (r): PerpsBigRow => ({
      tradeId: r.trade_id,
      ts: r.ts,
      ...nameOf(insts, r.instrument_id),
      side: side(r.side),
      price: r.price,
      quantity: r.quantity,
      notional: r.notional,
      liq: r.liq === 1,
    }),
  );

  return {
    updatedAt: nowSec,
    filter,
    since,
    hours,
    day: totals(db, nowSec - 86_400, null),
    week: totals(db, nowSec - PERPS_LIQ_DAYS * 86_400, null),
    ranking,
    latest: liqRows(db, insts, PERPS_LIQ_LATEST, null),
    big: { matched: sum.n, usd: sum.usd, rows: bigRows },
    instruments: live
      .map((r) => nameOf(insts, r.instrument_id))
      .sort((a, b) => a.display.localeCompare(b.display)),
    lagging,
    lastReadAt: run?.lastOkAt ?? null,
    pushOpen: getPerpsLiqAlerts(db),
  };
}

/**
 * 品种页「实际爆仓（近 24 小时）」。柱、合计和最新爆仓用同一个时间窗：从 24 小时前那一刻所在的整点起到现在（25 根
 * 柱，第一根可能多出不到一小时），所以柱加起来就是合计。
 */
export interface PerpsInstrumentLiq {
  /** 这个品种第一次有成交的那个小时；还没读到过是 null（写「还没有记录」）。 */
  since: number | null;
  /** 最近一次读成功的时刻；没读过是 null。 */
  readAt: number | null;
  /** 时间窗的开头（24 小时前那一刻所在的整点）。 */
  from: number;
  /** 每小时一个，从旧到新，不早于 since。 */
  hours: PerpsLiqHour[];
  totals: PerpsLiqTotals;
  latest: PerpsLiqRow[];
}

export function readInstrumentLiq(
  db: DB,
  instrumentId: number,
  nowSec: number,
): PerpsInstrumentLiq {
  const insts = instruments(db);
  const since = firstHour(db, instrumentId);
  const readAt = readTradesCursor(db)[String(instrumentId)]?.readAt || null;
  const from = hourOf(nowSec - 86_400);
  return {
    since,
    readAt,
    from,
    hours: hourBars(db, nowSec, 25, since, instrumentId, readAt),
    totals: totals(db, from, instrumentId),
    latest: liqRows(db, insts, PERPS_LIQ_INSTRUMENT_LATEST, instrumentId, from),
  };
}
