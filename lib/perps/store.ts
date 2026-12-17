import type { DB } from "../db";
import type { PerpsPosition, PerpsStats, PerpsTicker } from "./client";

// 永续采集的五张表（Y5，T7，2026-12-17）。只采集，不做页面、不推送。
//
// | 表                | 一行                         | 写入            | 保留                 |
// | perps_instruments | 一个品种的最新行情           | 每分钟覆盖      | 只留最新             |
// | perps_series_1m   | 品种 × 分钟                  | 每分钟          | 14 天                |
// | perps_series_1h   | 品种 × 小时（由分钟表汇总）  | 每小时          | 400 天               |
// | perps_positions   | 一轮 × 品种 × 账户 × 方向    | 每 5 分钟一轮   | 最新一轮和上一轮     |
// | perps_stats_day   | 全站一天的成交额、未平仓、费 | 每天            | 永久                 |
//
// 未平仓的美元值 = 合约数 × 标记价，写入时算好。读不到的格子存 NULL，不存 0。

export const PERPS_1M_KEEP_DAYS = 14;
export const PERPS_1H_KEEP_DAYS = 400;

export function initializePerpsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS perps_instruments (instrument_id INTEGER PRIMARY KEY, symbol TEXT NOT NULL, index_price REAL, mark_price REAL, last_price REAL, mid_price REAL, open_interest REAL, oi_usd REAL, long_count INTEGER, short_count INTEGER, funding_rate REAL, next_funding INTEGER, at INTEGER, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS perps_series_1m (instrument_id INTEGER NOT NULL, minute INTEGER NOT NULL, mark_price REAL, oi_usd REAL, funding_rate REAL, long_count INTEGER, short_count INTEGER, PRIMARY KEY (instrument_id, minute));
    CREATE INDEX IF NOT EXISTS idx_perps_series_1m_minute ON perps_series_1m (minute);
    CREATE TABLE IF NOT EXISTS perps_series_1h (instrument_id INTEGER NOT NULL, hour INTEGER NOT NULL, mark_open REAL, mark_high REAL, mark_low REAL, mark_close REAL, oi_usd REAL, funding_rate REAL, long_count INTEGER, short_count INTEGER, minutes INTEGER NOT NULL, PRIMARY KEY (instrument_id, hour));
    CREATE INDEX IF NOT EXISTS idx_perps_series_1h_hour ON perps_series_1h (hour);
    CREATE TABLE IF NOT EXISTS perps_positions (round INTEGER NOT NULL, instrument_id INTEGER NOT NULL, account TEXT NOT NULL, side TEXT NOT NULL, rank INTEGER, size REAL, entry_price REAL, notional REAL, unrealized_pnl REAL, leverage REAL, PRIMARY KEY (round, instrument_id, account, side));
    CREATE INDEX IF NOT EXISTS idx_perps_positions_account ON perps_positions (account);
    CREATE TABLE IF NOT EXISTS perps_stats_day (day TEXT PRIMARY KEY, volume REAL, open_interest REAL, fees REAL, read_at INTEGER NOT NULL);
  `);
}

const minuteOf = (sec: number) => Math.floor(sec / 60) * 60;
export const hourOf = (sec: number) => Math.floor(sec / 3600) * 3600;

/** 一次 tickers：覆盖最新行情，写这一分钟的一行。返回写了几个品种。 */
export function writeTickers(
  db: DB,
  tickers: readonly PerpsTicker[],
  nowSec: number,
): number {
  const minute = minuteOf(nowSec);
  const up = db.prepare(
    `INSERT OR REPLACE INTO perps_instruments (instrument_id, symbol, index_price, mark_price, last_price, mid_price, open_interest, oi_usd, long_count, short_count, funding_rate, next_funding, at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const ins = db.prepare(
    `INSERT OR REPLACE INTO perps_series_1m (instrument_id, minute, mark_price, oi_usd, funding_rate, long_count, short_count) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    for (const t of tickers) {
      up.run(
        t.instrumentId,
        t.symbol,
        t.indexPrice,
        t.markPrice,
        t.lastPrice,
        t.midPrice,
        t.openInterest,
        t.openInterestUsd,
        t.longCount,
        t.shortCount,
        t.fundingRate,
        t.nextFundingSec,
        t.atSec,
        nowSec,
      );
      ins.run(
        t.instrumentId,
        minute,
        t.markPrice,
        t.openInterestUsd,
        t.fundingRate,
        t.longCount,
        t.shortCount,
      );
    }
  })();
  return tickers.length;
}

/**
 * 把 [hour, hour+3600) 的分钟行汇总成小时行（可重复跑，覆盖）。开收按分钟先后，高低按标记价，未平仓、
 * 资金费率、多空人数取这一小时最后一分钟（资金费率每小时整点结算，最后一分钟的就是这一小时结算的那个）。
 */
export function rollupHour(db: DB, hour: number): number {
  const rows = db
    .prepare(
      `SELECT instrument_id, minute, mark_price, oi_usd, funding_rate, long_count, short_count
         FROM perps_series_1m WHERE minute >= ? AND minute < ? ORDER BY instrument_id, minute`,
    )
    .all(hour, hour + 3600) as {
    instrument_id: number;
    minute: number;
    mark_price: number | null;
    oi_usd: number | null;
    funding_rate: number | null;
    long_count: number | null;
    short_count: number | null;
  }[];
  const by = new Map<number, typeof rows>();
  for (const r of rows) {
    const g = by.get(r.instrument_id);
    if (g) g.push(r);
    else by.set(r.instrument_id, [r]);
  }
  const ins = db.prepare(
    `INSERT OR REPLACE INTO perps_series_1h (instrument_id, hour, mark_open, mark_high, mark_low, mark_close, oi_usd, funding_rate, long_count, short_count, minutes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    for (const [id, g] of by) {
      const marks = g
        .map((r) => r.mark_price)
        .filter((v): v is number => v != null);
      const last = g[g.length - 1];
      ins.run(
        id,
        hour,
        marks.length ? marks[0] : null,
        marks.length ? Math.max(...marks) : null,
        marks.length ? Math.min(...marks) : null,
        marks.length ? marks[marks.length - 1] : null,
        last.oi_usd,
        last.funding_rate,
        last.long_count,
        last.short_count,
        g.length,
      );
    }
  })();
  return by.size;
}

/**
 * 一轮大户仓位：整轮写进去，然后只留最新一轮和上一轮（上一轮给 T29 做开平仓对比）。只把读全了的品种
 * 写进这一轮；读失败的品种这一轮没有行（读者按「这一轮没有这个品种」处理，不当成清仓）。
 */
export function writePositionsRound(
  db: DB,
  round: number,
  reads: readonly { instrumentId: number; rows: readonly PerpsPosition[] }[],
): number {
  const ins = db.prepare(
    `INSERT OR REPLACE INTO perps_positions (round, instrument_id, account, side, rank, size, entry_price, notional, unrealized_pnl, leverage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let n = 0;
  db.transaction(() => {
    for (const r of reads) {
      for (const p of r.rows) {
        ins.run(
          round,
          r.instrumentId,
          p.account,
          p.side ?? "",
          p.rank,
          p.size,
          p.entryPrice,
          p.notional,
          p.unrealizedPnl,
          p.leverage,
        );
        n++;
      }
    }
    const keep = db
      .prepare(
        "SELECT DISTINCT round FROM perps_positions ORDER BY round DESC LIMIT 2",
      )
      .all() as { round: number }[];
    if (keep.length === 2) {
      db.prepare("DELETE FROM perps_positions WHERE round < ?").run(
        keep[1].round,
      );
    }
  })();
  return n;
}

export function writeStatsDay(
  db: DB,
  day: string,
  s: PerpsStats,
  nowSec: number,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO perps_stats_day (day, volume, open_interest, fees, read_at) VALUES (?, ?, ?, ?, ?)",
  ).run(day, s.volume, s.openInterest, s.fees, nowSec);
}

export function prunePerps(db: DB, nowSec: number): { m1: number; h1: number } {
  const m1 = db
    .prepare("DELETE FROM perps_series_1m WHERE minute < ?")
    .run(nowSec - PERPS_1M_KEEP_DAYS * 86_400).changes;
  const h1 = db
    .prepare("DELETE FROM perps_series_1h WHERE hour < ?")
    .run(nowSec - PERPS_1H_KEEP_DAYS * 86_400).changes;
  return { m1, h1 };
}
