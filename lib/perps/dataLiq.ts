import type { DataWindow } from "../dataApi";
import {
  DATA_INTERVAL_SEC,
  type DataInterval,
  type DataPerpsLiqSide,
} from "../dataApiRules";
import type { DB } from "../db";
import { liqSlug, PERPS_LIQ_LAG_SEC } from "./liqBoard";
import { readTradesCursor } from "./trades";

// 数据接口 · 永续爆仓（Z10，docs/api-access.md §28）的读取层。只读 Z5 的两张表（lib/perps/trades.ts），零上游：
//   - 明细：perps_liquidations，上游标为爆仓的成交（只有保险基金接管的那部分，所以是下限），新的在前，按
//     `<毫秒>:<trade_id>` 往回翻页。
//   - 汇总：perps_trade_hour，每小时或每天的主动买入额、主动卖出额、成交笔数、多头 / 空头爆仓额、爆仓笔数。
//     给了品种：本站第一次读到它成交的那个小时以后、读成功的时刻以前，没有行 = 那一小时没有成交，是 0；
//     全站：有一个品种有行的小时才算读到了（最忙的 BTC 每分钟都有成交），一个都没有是 null（没读到）。
//     只给过完、而且读全了的时段：窗口的终点是读到哪一刻（全站按 /perps/liquidations 同一条：没落后的品种里
//     最早的那个读成功时刻；都落后了按读到过的品种里最早的那个）往前的最后一个整点（日线是 UTC 0 点）。
//     每一根带 hours：读到了几个小时（全站是有行的小时，品种是读成功以前、第一次有成交以后的小时）。
//
// 只是行情读数：不进评分、信号、推送和战绩。

interface InstRow {
  instrument_id: number;
  symbol: string;
  display_symbol: string | null;
  settled: number | null;
  opens_at: number | null;
}

export interface DataPerpsInstrument {
  instrumentId: number;
  /** 小写的交易对（btc-usd），参数 instrument 用的就是它。 */
  slug: string;
  display: string;
}

function instruments(db: DB): InstRow[] {
  return db
    .prepare(
      "SELECT instrument_id, symbol, display_symbol, settled, opens_at FROM perps_instruments",
    )
    .all() as InstRow[];
}

const toInstrument = (r: InstRow): DataPerpsInstrument => ({
  instrumentId: r.instrument_id,
  slug: liqSlug(r.symbol),
  display: r.display_symbol ?? r.symbol,
});

/** 按 slug 找品种（不分大小写）；不认识是 null。 */
export function findPerpsInstrument(
  db: DB,
  slug: string,
): DataPerpsInstrument | null {
  const want = slug.toLowerCase();
  const r = instruments(db).find((i) => liqSlug(i.symbol) === want);
  return r ? toInstrument(r) : null;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- 明细

export interface DataPerpsLiqRow {
  /** 上游的成交编号（≤ 9e15，在 JS 安全整数以内）。 */
  tradeId: number;
  instrument: string;
  display: string;
  /** 成交时刻：unix 秒和毫秒。 */
  ts: number;
  tsMs: number;
  /** 被强平的一方（按成交价和标记价推出来：价低于标记价是多头）。 */
  liquidated: DataPerpsLiqSide;
  /** 主动方：buy / sell。 */
  takerSide: "buy" | "sell";
  price: number;
  /** 合约数。 */
  quantity: number;
  /** 价 × 数量（美元）。 */
  notional: number;
  /** 上游给的标记价和接管方式（backstop）；没给是 null。 */
  mark: number | null;
  method: string | null;
}

export interface DataPerpsLiquidations {
  /** 回显：品种（slug）、被强平的一方、名义额至少多少美元；没筛是 null。 */
  instrument: string | null;
  side: DataPerpsLiqSide | null;
  minUsd: number;
  /** 时间窗：from 是往回 days 天的那一刻，to 是现在。 */
  window: DataWindow;
  /** 每个爆仓数都是下限（上游只标保险基金接管的成交）。 */
  lowerBound: true;
  /** 新的在前；最多 limit 行。 */
  rows: DataPerpsLiqRow[];
  /** 还有更早的：下一页把它原样放进 before；没有了是 null。 */
  next: string | null;
}

export function readDataLiquidations(
  db: DB,
  nowSec: number,
  opts: {
    instrument: DataPerpsInstrument | null;
    side: DataPerpsLiqSide | null;
    minUsd: number;
    days: number;
    limit: number;
    before: { tsMs: number; tradeId: number } | null;
  },
): DataPerpsLiquidations {
  const from = nowSec - opts.days * 86_400;
  const where = ["ts >= ?", "notional >= ?"];
  const args: (number | string)[] = [from, opts.minUsd];
  if (opts.instrument) {
    where.push("instrument_id = ?");
    args.push(opts.instrument.instrumentId);
  }
  if (opts.side) {
    where.push("liq_side = ?");
    args.push(opts.side);
  }
  if (opts.before) {
    where.push("(ts_ms < ? OR (ts_ms = ? AND trade_id < ?))");
    args.push(opts.before.tsMs, opts.before.tsMs, opts.before.tradeId);
  }
  const rows = db
    .prepare(
      `SELECT trade_id, instrument_id, ts, ts_ms, side, liq_side, price, quantity, notional, mark, method
         FROM perps_liquidations WHERE ${where.join(" AND ")}
        ORDER BY ts_ms DESC, trade_id DESC LIMIT ?`,
    )
    .all(...args, opts.limit) as {
    trade_id: number;
    instrument_id: number;
    ts: number;
    ts_ms: number;
    side: string;
    liq_side: string;
    price: number;
    quantity: number;
    notional: number;
    mark: number | null;
    method: string | null;
  }[];
  const insts = new Map(instruments(db).map((r) => [r.instrument_id, r]));
  const out: DataPerpsLiqRow[] = rows.map((r) => {
    const inst = insts.get(r.instrument_id);
    return {
      tradeId: r.trade_id,
      instrument: inst ? liqSlug(inst.symbol) : String(r.instrument_id),
      display: inst
        ? (inst.display_symbol ?? inst.symbol)
        : `#${r.instrument_id}`,
      ts: r.ts,
      tsMs: r.ts_ms,
      liquidated: r.liq_side === "short" ? "short" : "long",
      takerSide: r.side === "short" ? "sell" : "buy",
      price: r.price,
      quantity: r.quantity,
      notional: round2(r.notional),
      mark: r.mark,
      method: r.method,
    };
  });
  const last = out.at(-1);
  return {
    instrument: opts.instrument?.slug ?? null,
    side: opts.side,
    minUsd: opts.minUsd,
    window: { from, to: nowSec },
    lowerBound: true,
    rows: out,
    next:
      last && out.length === opts.limit ? `${last.tsMs}:${last.tradeId}` : null,
  };
}

// ---------------------------------------------------------------- 汇总

export interface DataPerpsLiqPoint {
  /** 这一根的起点（unix 秒；日线是 UTC 0 点）。 */
  ts: number;
  /** 这一根里读到了几个小时；0 时下面几项都是 null（没读到），不是 0。 */
  hours: number;
  /** 主动买入额、主动卖出额（美元）和成交笔数（不含结算平仓）。 */
  buyUsd: number | null;
  sellUsd: number | null;
  trades: number | null;
  /** 多头、空头被强平的名义额（美元，下限）和爆仓笔数。 */
  liqLongUsd: number | null;
  liqShortUsd: number | null;
  liqCount: number | null;
}

export interface DataPerpsLiqHistory {
  /** 回显：给了品种是它，全站合计是 null。 */
  instrument: DataPerpsInstrument | null;
  /** 过完、读全了的时段；本站还没读到过成交时是 null。 */
  window: DataWindow | null;
  /** 读到了哪一刻（窗口终点由它往前取整）。 */
  readThrough: number | null;
  /** 本站第一次读到成交的那个小时（给了品种是这个品种的）；在那之前没有点。 */
  recordedSince: number | null;
  lowerBound: true;
  points: DataPerpsLiqPoint[];
}

/** 全站读到了哪一刻：没落后的品种里最早的读成功时刻；都落后了按读到过的品种里最早的那个。 */
export function siteReadThrough(db: DB, nowSec: number): number | null {
  const cursor = readTradesCursor(db);
  const readAts = instruments(db)
    .filter(
      (r) => r.settled !== 1 && (r.opens_at == null || r.opens_at <= nowSec),
    )
    .map((r) => cursor[String(r.instrument_id)]?.readAt || 0)
    .filter((t) => t > 0);
  if (!readAts.length) return null;
  const fresh = readAts.filter((t) => t >= nowSec - PERPS_LIQ_LAG_SEC);
  return Math.min(...(fresh.length ? fresh : readAts));
}

export function readDataLiqHistory(
  db: DB,
  nowSec: number,
  opts: {
    instrument: DataPerpsInstrument | null;
    interval: Exclude<DataInterval, "5m">;
    days: number;
  },
): DataPerpsLiqHistory {
  const inst = opts.instrument;
  const first = (
    db
      .prepare(
        `SELECT MIN(hour) AS h FROM perps_trade_hour${inst ? " WHERE instrument_id = ?" : ""}`,
      )
      .get(...(inst ? [inst.instrumentId] : [])) as { h: number | null }
  ).h;
  const readThrough = inst
    ? readTradesCursor(db)[String(inst.instrumentId)]?.readAt || null
    : siteReadThrough(db, nowSec);
  const empty = {
    instrument: inst,
    window: null,
    readThrough,
    recordedSince: first ?? null,
    lowerBound: true as const,
    points: [],
  };
  if (first == null || readThrough == null) return empty;
  const step = DATA_INTERVAL_SEC[opts.interval];
  // 读全了的小时到 throughHour 为止（不含）；窗口终点再按粒度往前取整。
  const throughHour = Math.floor(readThrough / 3600) * 3600;
  const to = Math.floor(throughHour / step) * step;
  const from = to - opts.days * 86_400;
  const start = Math.max(from, Math.floor(first / step) * step);
  if (start >= to) {
    return { ...empty, window: { from, to } };
  }
  const rows = db
    .prepare(
      `SELECT hour, SUM(buy_usd) AS b, SUM(sell_usd) AS s, SUM(trades) AS t,
              SUM(liq_long_usd) AS ll, SUM(liq_short_usd) AS ls, SUM(liq_count) AS lc
         FROM perps_trade_hour WHERE hour >= ? AND hour < ?${inst ? " AND instrument_id = ?" : ""}
        GROUP BY hour`,
    )
    .all(...(inst ? [start, to, inst.instrumentId] : [start, to])) as {
    hour: number;
    b: number;
    s: number;
    t: number;
    ll: number;
    ls: number;
    lc: number;
  }[];
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  const points: DataPerpsLiqPoint[] = [];
  for (let b = start; b < to; b += step) {
    let hours = 0;
    const acc = { b: 0, s: 0, t: 0, ll: 0, ls: 0, lc: 0 };
    for (let h = b; h < b + step; h += 3600) {
      const r = byHour.get(h);
      // 品种：第一次有成交以后、读成功以前的小时都算读到了（没有行是 0）；全站：有行才算。
      const read = inst ? h >= first && h < throughHour : r != null;
      if (!read) continue;
      hours += 1;
      if (r) {
        acc.b += r.b;
        acc.s += r.s;
        acc.t += r.t;
        acc.ll += r.ll;
        acc.ls += r.ls;
        acc.lc += r.lc;
      }
    }
    points.push({
      ts: b,
      hours,
      buyUsd: hours ? round2(acc.b) : null,
      sellUsd: hours ? round2(acc.s) : null,
      trades: hours ? acc.t : null,
      liqLongUsd: hours ? round2(acc.ll) : null,
      liqShortUsd: hours ? round2(acc.ls) : null,
      liqCount: hours ? acc.lc : null,
    });
  }
  return { ...empty, window: { from, to }, points };
}
