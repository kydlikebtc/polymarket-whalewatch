import type { DB } from "../db";
import type {
  PerpsInstrumentInfo,
  PerpsInstrumentStat,
  PerpsLeaderRow,
  PerpsPosition,
  PerpsStats,
  PerpsTicker,
} from "./client";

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
//
// T27（Y6）给 perps_instruments 补了两组列，各自的写入互不覆盖（tickers 每分钟只改行情那几列）：
//   - 品种信息（info/instruments，每天一次）：category、display_symbol、base_asset、max_leverage、
//     risk_tiers（JSON）、funding_interval_sec、isolated_only、close_only、settled、info_at；
//   - 24 小时统计（info/statistics，每轮仓位一次）：volume_24h、open_24h、stats_at。
// perps_stats_day 补 week_board_accounts：那天读到的周盈亏榜总人数（指标条第四个数）。
//
// T29（Y8）加两张表：
//   - perps_position_reads：一轮 × 品种一行，这个品种这一轮读全没有（ok）、上游报的仓位总数（total）、
//     本站存下几行（rows）。和 perps_positions 一样只留最新两轮。开平仓事件只比两轮都读全的品种。
//   - perps_events：相邻两轮比出来的开仓 / 加仓 / 减仓 / 平仓 / 反手（lib/perps/events.ts），留 90 天。
//
// T32（Y10）：perps_leaderboard_day（建表在 ./boardSchema.ts）每天存周盈亏榜前 500 名，留 400 天。
//
// Z2：perps_instruments 加 opens_at（秒，品种信息里有才写）：先上架、后开盘的品种，开盘前总表单列「即将开盘」。品种
// 信息改成每小时读一次，新品种出现时提前读。另加 perps_funding_hour：上游的资金费率结算记录（info/funding），只在
// 第一次见到一个品种时往回补 30 天，一个品种 × 一期（整点小时）一行，留 400 天。本站自己的小时表
// （perps_series_1h.funding_rate）有读数的小时以本站为准，没有的小时才用这张表补。
//
// Z5（lib/perps/trades.ts）加三张表，按公开成交流水（info/trades）往后读：perps_liquidations（上游标了爆仓的每一笔，
// 只有保险基金接管的那部分，90 天）、perps_big_trades（名义额 ≥ $50,000 的成交，90 天）、perps_trade_hour（品种 ×
// 小时的主动买卖额、笔数、多空爆仓额和笔数，400 天，按读到的行累加）。
//
// Z7（lib/perps/liqAlerts.ts）：perps_liquidations 加 seen_at（哪一轮读到的），爆仓提醒的游标按它走；频道发过的
// 提醒记在 perps_liq_alerts（建表在 ./liqSchema.ts，90 天，这里一起删）。

export const PERPS_1M_KEEP_DAYS = 14;
export const PERPS_1H_KEEP_DAYS = 400;
export const PERPS_FALSE_CHECKS_KEEP_DAYS = 30;
export const PERPS_EVENTS_KEEP_DAYS = 90;
export const PERPS_BOARD_KEEP_DAYS = 400;
/** 每天存周盈亏榜前几名（T32）。 */
export const PERPS_BOARD_DAY_TOP = 500;
/** 成交与爆仓明细（Z5）留几天。 */
export const PERPS_TRADES_KEEP_DAYS = 90;
/** 成交小时汇总（Z5）留几天。 */
export const PERPS_TRADE_HOUR_KEEP_DAYS = 400;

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
    CREATE TABLE IF NOT EXISTS perps_position_reads (round INTEGER NOT NULL, instrument_id INTEGER NOT NULL, ok INTEGER NOT NULL, total INTEGER, rows INTEGER NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (round, instrument_id));
    CREATE TABLE IF NOT EXISTS perps_events (round INTEGER NOT NULL, ts INTEGER NOT NULL, instrument_id INTEGER NOT NULL, symbol TEXT NOT NULL, account TEXT NOT NULL, type TEXT NOT NULL, side TEXT NOT NULL, size_before REAL, size_after REAL, notional REAL, price REAL, PRIMARY KEY (round, symbol, account));
    CREATE INDEX IF NOT EXISTS idx_perps_events_ts ON perps_events (ts);
    CREATE INDEX IF NOT EXISTS idx_perps_events_account ON perps_events (account);
    CREATE TABLE IF NOT EXISTS perps_funding_hour (instrument_id INTEGER NOT NULL, hour INTEGER NOT NULL, rate REAL NOT NULL, PRIMARY KEY (instrument_id, hour));
    CREATE INDEX IF NOT EXISTS idx_perps_funding_hour_hour ON perps_funding_hour (hour);
    CREATE TABLE IF NOT EXISTS perps_liquidations (trade_id INTEGER PRIMARY KEY, instrument_id INTEGER NOT NULL, ts INTEGER NOT NULL, ts_ms INTEGER NOT NULL, side TEXT NOT NULL, liq_side TEXT NOT NULL, price REAL NOT NULL, quantity REAL NOT NULL, notional REAL NOT NULL, mark REAL, method TEXT, seen_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_perps_liquidations_ts ON perps_liquidations (ts);
    CREATE INDEX IF NOT EXISTS idx_perps_liquidations_inst ON perps_liquidations (instrument_id, ts);
    CREATE TABLE IF NOT EXISTS perps_big_trades (trade_id INTEGER PRIMARY KEY, instrument_id INTEGER NOT NULL, ts INTEGER NOT NULL, ts_ms INTEGER NOT NULL, side TEXT NOT NULL, price REAL NOT NULL, quantity REAL NOT NULL, notional REAL NOT NULL, liq INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_perps_big_trades_ts ON perps_big_trades (ts);
    CREATE INDEX IF NOT EXISTS idx_perps_big_trades_inst ON perps_big_trades (instrument_id, ts);
    CREATE TABLE IF NOT EXISTS perps_trade_hour (instrument_id INTEGER NOT NULL, hour INTEGER NOT NULL, buy_usd REAL NOT NULL DEFAULT 0, sell_usd REAL NOT NULL DEFAULT 0, trades INTEGER NOT NULL DEFAULT 0, liq_long_usd REAL NOT NULL DEFAULT 0, liq_short_usd REAL NOT NULL DEFAULT 0, liq_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (instrument_id, hour));
    CREATE INDEX IF NOT EXISTS idx_perps_trade_hour_hour ON perps_trade_hour (hour);
  `);
  // 稳态库上只读：先看有没有，没有才 ALTER（lib/db.ts「初始化器不抢写锁」）。
  const have = (table: string) =>
    new Set(
      (
        db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
      ).map((c) => c.name),
    );
  const inst = have("perps_instruments");
  for (const [col, type] of INSTRUMENT_EXTRA_COLUMNS) {
    if (!inst.has(col)) {
      db.prepare(
        `ALTER TABLE perps_instruments ADD COLUMN ${col} ${type}`,
      ).run();
    }
  }
  if (!have("perps_stats_day").has("week_board_accounts")) {
    db.prepare(
      "ALTER TABLE perps_stats_day ADD COLUMN week_board_accounts INTEGER",
    ).run();
  }
  // Z7：爆仓是哪一轮读到的（那一轮开始的时刻，秒）。爆仓提醒按它往后走；加列以前的行是 NULL，永远不推。
  if (!have("perps_liquidations").has("seen_at")) {
    db.prepare(
      "ALTER TABLE perps_liquidations ADD COLUMN seen_at INTEGER",
    ).run();
  }
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_perps_liquidations_seen ON perps_liquidations (seen_at)",
  );
}

const INSTRUMENT_EXTRA_COLUMNS: [string, string][] = [
  ["category", "TEXT"],
  ["display_symbol", "TEXT"],
  ["base_asset", "TEXT"],
  ["max_leverage", "REAL"],
  ["risk_tiers", "TEXT"],
  ["funding_interval_sec", "INTEGER"],
  ["isolated_only", "INTEGER"],
  ["close_only", "INTEGER"],
  ["settled", "INTEGER"],
  ["info_at", "INTEGER"],
  ["volume_24h", "REAL"],
  ["open_24h", "REAL"],
  ["stats_at", "INTEGER"],
  ["opens_at", "INTEGER"],
];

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
    // 只改行情这几列：品种信息和 24 小时统计各有各的写入，不能每分钟被抹掉（T27）。
    `INSERT INTO perps_instruments (instrument_id, symbol, index_price, mark_price, last_price, mid_price, open_interest, oi_usd, long_count, short_count, funding_rate, next_funding, at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(instrument_id) DO UPDATE SET symbol = excluded.symbol, index_price = excluded.index_price, mark_price = excluded.mark_price,
       last_price = excluded.last_price, mid_price = excluded.mid_price, open_interest = excluded.open_interest, oi_usd = excluded.oi_usd,
       long_count = excluded.long_count, short_count = excluded.short_count, funding_rate = excluded.funding_rate,
       next_funding = excluded.next_funding, at = excluded.at, updated_at = excluded.updated_at`,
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
 *
 * 每个品种还在 perps_position_reads 记一行（T29）：读全了的 ok = 1、带上游报的 total 和存下的行数；
 * failed 里的（读失败、或者 429 以后这一轮没轮到的）ok = 0。
 */
export function writePositionsRound(
  db: DB,
  round: number,
  reads: readonly {
    instrumentId: number;
    rows: readonly PerpsPosition[];
    total?: number | null;
  }[],
  failed: readonly number[] = [],
): number {
  const rd = db.prepare(
    `INSERT OR REPLACE INTO perps_position_reads (round, instrument_id, ok, total, rows, read_at) VALUES (?, ?, ?, ?, ?, ?)`,
  );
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
      rd.run(round, r.instrumentId, 1, r.total ?? null, r.rows.length, round);
    }
    for (const id of failed) rd.run(round, id, 0, null, 0, round);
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
    const keepReads = db
      .prepare(
        "SELECT DISTINCT round FROM perps_position_reads ORDER BY round DESC LIMIT 2",
      )
      .all() as { round: number }[];
    if (keepReads.length === 2) {
      db.prepare("DELETE FROM perps_position_reads WHERE round < ?").run(
        keepReads[1].round,
      );
    }
  })();
  return n;
}

/**
 * 品种信息里没有、行情也这么久没更新的品种，当作已下架。12-18 用网页读取工具读了一次真接口：12-10 下架的
 * 15 个品种（ADA、LTC、SUI、TAO 等）直接从 info/instruments 里消失了，没有一行带 settlement，所以只看
 * settlement 永远判不出下架，品种表里的旧行会带着冻住的价格一直挂在总表上。
 */
export const PERPS_DELIST_STALE_SEC = 3600;
/** 品种信息这次至少给了这么多行（也不少于在架品种的一半），才拿「不在单子上」判下架：防止上游只回了半份。 */
export const PERPS_DELIST_MIN_ROWS = 10;

/**
 * 品种信息（每小时一次，新品种出现时提前读，Z2）。只更新已经在 tickers 里出现过的品种：品种表的行由 tickers 建，
 * 信息接口多出来的不建行（12-18 实读：还没开盘的品种 tickers 里已经有）。opens_at 照上游写，上游不给了就清成 NULL。
 * 品种表里有、这份单子里没有、行情一小时以上没更新的，记成已下架（settled = 1）；以后哪天又出现在单子里，照常更新时
 * settled 回到 0。返回更新了几个。
 */
export function writeInstrumentInfo(
  db: DB,
  infos: readonly PerpsInstrumentInfo[],
  nowSec: number,
): number {
  const up = db.prepare(
    `UPDATE perps_instruments SET category = ?, display_symbol = ?, base_asset = ?, max_leverage = ?, risk_tiers = ?,
       funding_interval_sec = ?, isolated_only = ?, close_only = ?, settled = ?, info_at = ?, opens_at = ?
     WHERE instrument_id = ?`,
  );
  const bit = (b: boolean | null) => (b == null ? null : b ? 1 : 0);
  let n = 0;
  db.transaction(() => {
    for (const i of infos) {
      n += up.run(
        i.category,
        i.displaySymbol,
        i.baseAsset,
        i.maxLeverage,
        i.riskTiers.length ? JSON.stringify(i.riskTiers) : null,
        i.fundingIntervalSec,
        bit(i.isolatedOnly),
        bit(i.closeOnly),
        i.settled ? 1 : 0,
        nowSec,
        i.opensAt ?? null,
        i.instrumentId,
      ).changes;
    }
    const listed = db
      .prepare(
        "SELECT instrument_id, updated_at FROM perps_instruments WHERE COALESCE(settled, 0) = 0",
      )
      .all() as { instrument_id: number; updated_at: number }[];
    if (
      infos.length >= PERPS_DELIST_MIN_ROWS &&
      infos.length * 2 >= listed.length
    ) {
      const present = new Set(infos.map((i) => i.instrumentId));
      const gone = db.prepare(
        "UPDATE perps_instruments SET settled = 1, info_at = ? WHERE instrument_id = ?",
      );
      for (const r of listed) {
        if (
          !present.has(r.instrument_id) &&
          r.updated_at < nowSec - PERPS_DELIST_STALE_SEC
        )
          gone.run(nowSec, r.instrument_id);
      }
    }
  })();
  return n;
}

/**
 * 一次结算记录属于哪个整点小时（Z2）：结算发生在整点（上游的时刻比整点晚几十毫秒），费率属于刚结束的那一期，也就是
 * 整点前那一小时。和本站小时表的 hour 对齐：perps_series_1h 那一小时的 funding_rate 是这一小时最后一分钟读到的当期
 * 费率，正是整点要结算的那个。
 */
export function fundingHourOf(atMs: number): number {
  return Math.round(atMs / 3_600_000) * 3600 - 3600;
}

/** 一个品种的资金费率结算记录（Z2 补历史）。同一小时已有的行用新读到的覆盖。返回写了几行。 */
export function writeFundingHistory(
  db: DB,
  instrumentId: number,
  points: readonly { atMs: number; rate: number }[],
): number {
  const ins = db.prepare(
    "INSERT OR REPLACE INTO perps_funding_hour (instrument_id, hour, rate) VALUES (?, ?, ?)",
  );
  let n = 0;
  db.transaction(() => {
    for (const p of points) {
      if (!Number.isFinite(p.rate) || !Number.isFinite(p.atMs)) continue;
      n += ins.run(instrumentId, fundingHourOf(p.atMs), p.rate).changes;
    }
  })();
  return n;
}

/**
 * 24 小时统计（每轮仓位一次）。这一次没读到的品种把旧值清成 NULL：页面上宁可显示横线，也不显示
 * 几小时前的 24 小时成交额。
 */
export function writeInstrumentStats(
  db: DB,
  stats: readonly PerpsInstrumentStat[],
  nowSec: number,
): number {
  const byId = new Map(stats.map((x) => [x.instrumentId, x]));
  const ids = db
    .prepare("SELECT instrument_id FROM perps_instruments")
    .all() as { instrument_id: number }[];
  const up = db.prepare(
    "UPDATE perps_instruments SET volume_24h = ?, open_24h = ?, stats_at = ? WHERE instrument_id = ?",
  );
  let n = 0;
  db.transaction(() => {
    for (const { instrument_id } of ids) {
      const x = byId.get(instrument_id);
      up.run(x?.volume24h ?? null, x?.open24h ?? null, nowSec, instrument_id);
      if (x) n++;
    }
  })();
  return n;
}

/** 那天读到的周盈亏榜总人数。那天的统计行还没有时先建一行（成交额等为空）。 */
export function writeWeekBoardAccounts(
  db: DB,
  day: string,
  total: number | null,
  nowSec: number,
): void {
  db.prepare(
    `INSERT INTO perps_stats_day (day, read_at, week_board_accounts) VALUES (?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET week_board_accounts = excluded.week_board_accounts`,
  ).run(day, nowSec, total);
}

/** 一天的周盈亏榜前 500 名（T32）：整天替换，名次缺的按读到的顺序补。 */
export function writeLeaderboardDay(
  db: DB,
  day: string,
  rows: readonly PerpsLeaderRow[],
  nowSec: number,
): number {
  const ins = db.prepare(
    `INSERT OR REPLACE INTO perps_leaderboard_day (day, account, rank, pnl, roi, notional, account_value, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    db.prepare("DELETE FROM perps_leaderboard_day WHERE day = ?").run(day);
    rows.forEach((r, i) =>
      ins.run(
        day,
        r.account.toLowerCase(),
        r.rank ?? i + 1,
        r.pnl,
        r.roi,
        r.notional,
        r.accountValue,
        nowSec,
      ),
    );
  })();
  return rows.length;
}

export function writeStatsDay(
  db: DB,
  day: string,
  s: PerpsStats,
  nowSec: number,
): void {
  db.prepare(
    `INSERT INTO perps_stats_day (day, volume, open_interest, fees, read_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET volume = excluded.volume, open_interest = excluded.open_interest, fees = excluded.fees, read_at = excluded.read_at`,
  ).run(day, s.volume, s.openInterest, s.fees, nowSec);
}

/** 成交与爆仓（Z5）的过期行：明细和频道爆仓提醒（Z7）90 天，小时汇总 400 天。返回删了几行。 */
export function pruneTrades(db: DB, nowSec: number): number {
  let n = 0;
  n += db
    .prepare("DELETE FROM perps_liquidations WHERE ts < ?")
    .run(nowSec - PERPS_TRADES_KEEP_DAYS * 86_400).changes;
  n += db
    .prepare("DELETE FROM perps_big_trades WHERE ts < ?")
    .run(nowSec - PERPS_TRADES_KEEP_DAYS * 86_400).changes;
  n += db
    .prepare("DELETE FROM perps_trade_hour WHERE hour < ?")
    .run(nowSec - PERPS_TRADE_HOUR_KEEP_DAYS * 86_400).changes;
  // 频道发过的爆仓提醒（Z7）：和明细一样 90 天。
  try {
    n += db
      .prepare("DELETE FROM perps_liq_alerts WHERE created_at < ?")
      .run(nowSec - PERPS_TRADES_KEEP_DAYS * 86_400).changes;
  } catch {
    // 旧库没有这张表。
  }
  return n;
}

export function prunePerps(
  db: DB,
  nowSec: number,
): {
  m1: number;
  h1: number;
  events: number;
  checks: number;
  board: number;
  funding: number;
  trades: number;
} {
  const m1 = db
    .prepare("DELETE FROM perps_series_1m WHERE minute < ?")
    .run(nowSec - PERPS_1M_KEEP_DAYS * 86_400).changes;
  const h1 = db
    .prepare("DELETE FROM perps_series_1h WHERE hour < ?")
    .run(nowSec - PERPS_1H_KEEP_DAYS * 86_400).changes;
  // 上游的资金费率结算记录（Z2）：和小时表一样留 400 天。
  const funding = db
    .prepare("DELETE FROM perps_funding_hour WHERE hour < ?")
    .run(nowSec - PERPS_1H_KEEP_DAYS * 86_400).changes;
  const events = db
    .prepare("DELETE FROM perps_events WHERE ts < ?")
    .run(nowSec - PERPS_EVENTS_KEEP_DAYS * 86_400).changes;
  // 关口 P2 的误报核对（T30，lib/perps/falseCheck.ts）：读数只看 7 天，留 30 天。
  let checks = 0;
  try {
    checks = db
      .prepare("DELETE FROM perps_false_checks WHERE sampled_at < ?")
      .run(nowSec - PERPS_FALSE_CHECKS_KEEP_DAYS * 86_400).changes;
  } catch {
    checks = 0;
  }
  // 周盈亏榜每天一份（T32）：留 400 天。
  let board = 0;
  try {
    board = db
      .prepare("DELETE FROM perps_leaderboard_day WHERE day < ?")
      .run(
        new Date((nowSec - PERPS_BOARD_KEEP_DAYS * 86_400) * 1000)
          .toISOString()
          .slice(0, 10),
      ).changes;
  } catch {
    board = 0;
  }
  // 成交与爆仓（Z5）：明细 90 天，小时汇总 400 天。
  const trades = pruneTrades(db, nowSec);
  return { m1, h1, events, checks, board, funding, trades };
}
