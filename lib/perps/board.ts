import type { DB } from "../db";
import { parseRiskTiers, readLiqMap, type LiqMap } from "./liquidation";
import { readInstrumentLiq, type PerpsInstrumentLiq } from "./liqBoard";
import {
  isUncategorized,
  perpsCategoryOf,
  type PerpsCategory,
} from "./categories";

// 永续总表和品种页的读层（Y6，T27）。只读 T7 的五张表和 T27 补的列，零上游。
//
// 读数规则（阶段 4 细化文档）：
// - 1 小时、24 小时涨跌：现在的标记价对 60 分钟前、24 小时前那一分钟的标记价（perps_series_1m，留 14 天）；
//   那一分钟没有读数就往前找最多 5 分钟，再找不到是 null。未平仓 24 小时变化同理。
// - 资金费率是「每期」的（上游的结算间隔，通常 1 小时）；年化 = 每期 × 一年的期数，读不到间隔按 1 小时算，
//   fundingIntervalAssumed 标出来。
// - 大户多空：最新一轮 perps_positions 里这个品种多头、空头的名义价值合计。这一轮这个品种一行都没有时是
//   null（读失败和真没有大户分不开，T29 补读取记录之前一律当读不到）。
// - 已下架（settled）的品种不列；只能平仓（close_only）的照常列，带标记。
// - 读不到的格子一律 null，页面显示横线。
// - Z2：品种信息带的开盘时刻（opens_at）还没到的品种不进总表，单列在 upcoming（按开盘时刻排），不计入品种数、
//   未平仓合计和品类计数；过了开盘时刻自动回到总表。
// - Z2：资金费率曲线里本站没读到的小时，用上游的结算记录（perps_funding_hour，第一次见到品种时往回补 30 天）补。

export const PERPS_LOOKBACK_SLACK_SEC = 5 * 60;
/** 24 小时统计多久没更新就不算（每 5 分钟一轮，给两轮多一点余量）。 */
export const PERPS_STATS_FRESH_SEC = 15 * 60;
/** 行情多久没更新算陈旧（和管理页状态卡同一个数）。 */
export const PERPS_BOARD_STALE_SEC = 10 * 60;
const YEAR_SEC = 365 * 86_400;

export interface PerpsBoardRow {
  instrumentId: number;
  symbol: string;
  /** 页面显示用：上游的 display_symbol，没有就用 symbol。 */
  display: string;
  /** 品种页路径段：symbol 小写。 */
  slug: string;
  baseAsset: string | null;
  category: PerpsCategory;
  closeOnly: boolean;
  markPrice: number | null;
  indexPrice: number | null;
  /** 比例：0.012 = +1.2%。 */
  change1h: number | null;
  change24h: number | null;
  oiUsd: number | null;
  oiChange24h: number | null;
  volume24h: number | null;
  /** 每期费率（小数）。 */
  fundingRate: number | null;
  fundingIntervalSec: number;
  fundingIntervalAssumed: boolean;
  /** 年化（小数）。 */
  fundingAnnual: number | null;
  nextFunding: number | null;
  longCount: number | null;
  shortCount: number | null;
  whaleLongUsd: number | null;
  whaleShortUsd: number | null;
  /** 标记价相对指数价的偏离（比例）。 */
  markIndexGap: number | null;
  maxLeverage: number | null;
  updatedAt: number;
  /** 还没开盘时是开盘时刻（秒）；已经开盘、或者上游没给是 null（Z2）。 */
  opensAt: number | null;
}

export interface PerpsBoardKpis {
  /** Σ 各品种 24 小时成交额；24 小时统计不新鲜或一个都没有时是 null。 */
  volume24h: number | null;
  oiUsd: number | null;
  /** 上游全站统计的手续费：最近一个有数的 UTC 日。 */
  fees: number | null;
  feesDay: string | null;
  weekBoardAccounts: number | null;
  weekBoardDay: string | null;
}

export interface PerpsBoard {
  updatedAt: number;
  /** 行情最近一次写入的时刻；从没采集过是 null。 */
  asOf: number | null;
  stale: boolean;
  kpis: PerpsBoardKpis;
  rows: PerpsBoardRow[];
  /** 已上架、还没开盘的品种，按开盘时刻从早到晚（Z2）。不在 rows 里，不计入 kpis。 */
  upcoming: PerpsBoardRow[];
  /** 最新一轮大户仓位的时刻。 */
  positionsRound: number | null;
}

interface InstRow {
  instrument_id: number;
  symbol: string;
  display_symbol: string | null;
  base_asset: string | null;
  category: string | null;
  close_only: number | null;
  settled: number | null;
  mark_price: number | null;
  index_price: number | null;
  oi_usd: number | null;
  funding_rate: number | null;
  funding_interval_sec: number | null;
  next_funding: number | null;
  long_count: number | null;
  short_count: number | null;
  volume_24h: number | null;
  stats_at: number | null;
  max_leverage: number | null;
  risk_tiers: string | null;
  updated_at: number;
  opens_at: number | null;
}

const ratio = (now: number | null, then: number | null) =>
  now != null && then != null && then > 0 ? now / then - 1 : null;

export function perpsSlug(symbol: string): string {
  return symbol.trim().toLowerCase();
}

/** minute 这一分钟（或往前最多 5 分钟里最近的一分钟）的分钟行。 */
function minuteAt(
  db: DB,
  instrumentId: number,
  minute: number,
): { mark_price: number | null; oi_usd: number | null } | null {
  return (
    (db
      .prepare(
        `SELECT mark_price, oi_usd FROM perps_series_1m
         WHERE instrument_id = ? AND minute <= ? AND minute >= ?
         ORDER BY minute DESC LIMIT 1`,
      )
      .get(instrumentId, minute, minute - PERPS_LOOKBACK_SLACK_SEC) as
      | { mark_price: number | null; oi_usd: number | null }
      | undefined) ?? null
  );
}

function latestRound(db: DB): number | null {
  const r = db.prepare("SELECT MAX(round) AS r FROM perps_positions").get() as {
    r: number | null;
  };
  return r.r ?? null;
}

function rowOf(
  db: DB,
  r: InstRow,
  whales: Map<number, { long: number; short: number }>,
  nowSec: number,
): PerpsBoardRow {
  const minute = Math.floor(r.updated_at / 60) * 60;
  const h1 = minuteAt(db, r.instrument_id, minute - 3600);
  const d1 = minuteAt(db, r.instrument_id, minute - 86_400);
  const intervalKnown =
    r.funding_interval_sec != null && r.funding_interval_sec > 0;
  const interval = intervalKnown ? r.funding_interval_sec! : 3600;
  const w = whales.get(r.instrument_id);
  const statsFresh =
    r.stats_at != null && nowSec - r.stats_at <= PERPS_STATS_FRESH_SEC;
  return {
    instrumentId: r.instrument_id,
    symbol: r.symbol,
    display: r.display_symbol ?? r.symbol,
    slug: perpsSlug(r.symbol),
    baseAsset: r.base_asset,
    category: perpsCategoryOf(r.category, r.base_asset),
    closeOnly: r.close_only === 1,
    markPrice: r.mark_price,
    indexPrice: r.index_price,
    change1h: ratio(r.mark_price, h1?.mark_price ?? null),
    change24h: ratio(r.mark_price, d1?.mark_price ?? null),
    oiUsd: r.oi_usd,
    oiChange24h: ratio(r.oi_usd, d1?.oi_usd ?? null),
    volume24h: statsFresh ? r.volume_24h : null,
    fundingRate: r.funding_rate,
    fundingIntervalSec: interval,
    fundingIntervalAssumed: !intervalKnown,
    fundingAnnual:
      r.funding_rate != null ? r.funding_rate * (YEAR_SEC / interval) : null,
    nextFunding: r.next_funding,
    longCount: r.long_count,
    shortCount: r.short_count,
    whaleLongUsd: w ? w.long : null,
    whaleShortUsd: w ? w.short : null,
    markIndexGap: ratio(r.mark_price, r.index_price),
    maxLeverage: r.max_leverage,
    updatedAt: r.updated_at,
    opensAt: r.opens_at != null && r.opens_at > nowSec ? r.opens_at : null,
  };
}

function whaleSides(
  db: DB,
  round: number | null,
): Map<number, { long: number; short: number }> {
  const out = new Map<number, { long: number; short: number }>();
  if (round == null) return out;
  const rows = db
    .prepare(
      `SELECT instrument_id, side, SUM(notional) AS usd FROM perps_positions
       WHERE round = ? AND notional IS NOT NULL GROUP BY instrument_id, side`,
    )
    .all(round) as { instrument_id: number; side: string; usd: number }[];
  for (const r of rows) {
    const cur = out.get(r.instrument_id) ?? { long: 0, short: 0 };
    if (r.side === "long") cur.long += r.usd;
    else if (r.side === "short") cur.short += r.usd;
    out.set(r.instrument_id, cur);
  }
  return out;
}

const INST_SQL = `SELECT instrument_id, symbol, display_symbol, base_asset, category, close_only, settled, mark_price,
  index_price, oi_usd, funding_rate, funding_interval_sec, next_funding, long_count, short_count, volume_24h, stats_at,
  max_leverage, risk_tiers, updated_at, opens_at FROM perps_instruments`;

export function readPerpsBoard(db: DB, nowSec: number): PerpsBoard {
  const insts = (db.prepare(INST_SQL).all() as InstRow[]).filter(
    (r) => r.settled !== 1,
  );
  const round = latestRound(db);
  const whales = whaleSides(db, round);
  const all = insts.map((r) => rowOf(db, r, whales, nowSec));
  const rows = all
    .filter((r) => r.opensAt == null)
    .sort(
      (a, b) =>
        (b.oiUsd ?? -1) - (a.oiUsd ?? -1) || a.symbol.localeCompare(b.symbol),
    );
  const upcoming = all
    .filter((r) => r.opensAt != null)
    .sort(
      (a, b) => a.opensAt! - b.opensAt! || a.symbol.localeCompare(b.symbol),
    );
  const asOf = insts.length
    ? Math.max(...insts.map((r) => r.updated_at))
    : null;
  const vols = rows
    .map((r) => r.volume24h)
    .filter((v): v is number => v != null);
  const ois = rows.map((r) => r.oiUsd).filter((v): v is number => v != null);
  const fees = db
    .prepare(
      "SELECT day, fees FROM perps_stats_day WHERE fees IS NOT NULL ORDER BY day DESC LIMIT 1",
    )
    .get() as { day: string; fees: number } | undefined;
  const board = db
    .prepare(
      "SELECT day, week_board_accounts AS n FROM perps_stats_day WHERE week_board_accounts IS NOT NULL ORDER BY day DESC LIMIT 1",
    )
    .get() as { day: string; n: number } | undefined;
  return {
    updatedAt: nowSec,
    asOf,
    stale: asOf == null || nowSec - asOf > PERPS_BOARD_STALE_SEC,
    kpis: {
      volume24h: vols.length ? vols.reduce((a, b) => a + b, 0) : null,
      oiUsd: ois.length ? ois.reduce((a, b) => a + b, 0) : null,
      fees: fees?.fees ?? null,
      feesDay: fees?.day ?? null,
      weekBoardAccounts: board?.n ?? null,
      weekBoardDay: board?.day ?? null,
    },
    rows,
    upcoming,
    positionsRound: round,
  };
}

// ---------------------------------------------------------------- 品种页

export const PERPS_RANGES = ["7d", "30d", "all"] as const;
export type PerpsRange = (typeof PERPS_RANGES)[number];
export const PERPS_TOP_POSITIONS = 20;

export interface PerpsHourPoint {
  hour: number;
  markClose: number | null;
  oiUsd: number | null;
  fundingRate: number | null;
}

export interface PerpsPositionRow {
  rank: number | null;
  account: string;
  side: "long" | "short" | null;
  size: number | null;
  entryPrice: number | null;
  notional: number | null;
  unrealizedPnl: number | null;
  leverage: number | null;
}

export interface PerpsInstrumentView {
  updatedAt: number;
  row: PerpsBoardRow;
  range: PerpsRange;
  /** 小时表第一行的时刻：本站从这时开始记。 */
  recordedSince: number | null;
  /** 上游资金费率结算记录（Z2 补的）最早的一小时；没补过是 null。曲线从它和 recordedSince 里早的那个画起。 */
  fundingHistorySince: number | null;
  points: PerpsHourPoint[];
  positionsRound: number | null;
  positions: PerpsPositionRow[];
  /** 估算清算地图（T31）；没有仓位或标记价读不到是 null。 */
  liquidation: LiqMap | null;
  /** 上游标出的实际爆仓，近 24 小时（Z6）。 */
  actualLiq: PerpsInstrumentLiq;
}

export function parsePerpsRange(v: string | null | undefined): PerpsRange {
  return (PERPS_RANGES as readonly string[]).includes(v ?? "")
    ? (v as PerpsRange)
    : "7d";
}

/** slug（symbol 小写）认不出来、或者已下架，回 null。 */
export function readPerpsInstrument(
  db: DB,
  slug: string,
  range: PerpsRange,
  nowSec: number,
): PerpsInstrumentView | null {
  const inst = db
    .prepare(`${INST_SQL} WHERE lower(symbol) = ?`)
    .get(perpsSlug(slug)) as InstRow | undefined;
  if (!inst || inst.settled === 1) return null;
  const round = latestRound(db);
  const row = rowOf(db, inst, whaleSides(db, round), nowSec);
  const since =
    range === "all" ? 0 : nowSec - (range === "7d" ? 7 : 30) * 86_400;
  const own = (
    db
      .prepare(
        `SELECT hour, mark_close, oi_usd, funding_rate FROM perps_series_1h
         WHERE instrument_id = ? AND hour >= ? ORDER BY hour`,
      )
      .all(inst.instrument_id, since) as {
      hour: number;
      mark_close: number | null;
      oi_usd: number | null;
      funding_rate: number | null;
    }[]
  ).map((p) => ({
    hour: p.hour,
    markClose: p.mark_close,
    oiUsd: p.oi_usd,
    fundingRate: p.funding_rate,
  }));
  const points = withFundingHistory(db, inst.instrument_id, own, since);
  const first = db
    .prepare(
      "SELECT MIN(hour) AS h FROM perps_series_1h WHERE instrument_id = ?",
    )
    .get(inst.instrument_id) as { h: number | null };
  const histFirst = db
    .prepare(
      "SELECT MIN(hour) AS h FROM perps_funding_hour WHERE instrument_id = ?",
    )
    .get(inst.instrument_id) as { h: number | null };
  const positions =
    round == null
      ? []
      : (
          db
            .prepare(
              `SELECT rank, account, side, size, entry_price, notional, unrealized_pnl, leverage FROM perps_positions
               WHERE round = ? AND instrument_id = ? ORDER BY notional DESC NULLS LAST, account LIMIT ?`,
            )
            .all(round, inst.instrument_id, PERPS_TOP_POSITIONS) as {
            rank: number | null;
            account: string;
            side: string;
            size: number | null;
            entry_price: number | null;
            notional: number | null;
            unrealized_pnl: number | null;
            leverage: number | null;
          }[]
        ).map(
          (p): PerpsPositionRow => ({
            rank: p.rank,
            account: p.account,
            side: p.side === "long" || p.side === "short" ? p.side : null,
            size: p.size,
            entryPrice: p.entry_price,
            notional: p.notional,
            unrealizedPnl: p.unrealized_pnl,
            leverage: p.leverage,
          }),
        );
  return {
    updatedAt: nowSec,
    row,
    range,
    recordedSince: first.h ?? null,
    fundingHistorySince: histFirst.h ?? null,
    points,
    positionsRound: round,
    positions,
    liquidation: readLiqMap(
      db,
      inst.instrument_id,
      round,
      {
        maxLeverage: inst.max_leverage,
        riskTiers: parseRiskTiers(inst.risk_tiers),
      },
      inst.mark_price,
    ),
    actualLiq: readInstrumentLiq(db, inst.instrument_id, nowSec),
  };
}

/**
 * 本站小时读数并上上游的资金费率结算记录（Z2）：本站这一小时有费率就用本站的；没有费率、或者这一小时本站根本没读到，
 * 用结算记录补（没读到的小时补出来的点只有费率，标记价和未平仓是 null）。按小时从早到晚。
 */
export function withFundingHistory(
  db: DB,
  instrumentId: number,
  own: readonly PerpsHourPoint[],
  sinceSec: number,
): PerpsHourPoint[] {
  const hist = db
    .prepare(
      "SELECT hour, rate FROM perps_funding_hour WHERE instrument_id = ? AND hour >= ?",
    )
    .all(instrumentId, sinceSec) as { hour: number; rate: number }[];
  if (hist.length === 0) return [...own];
  const byHour = new Map(own.map((p) => [p.hour, { ...p }]));
  for (const h of hist) {
    const p = byHour.get(h.hour);
    if (!p)
      byHour.set(h.hour, {
        hour: h.hour,
        markClose: null,
        oiUsd: null,
        fundingRate: h.rate,
      });
    else if (p.fundingRate == null) p.fundingRate = h.rate;
  }
  return [...byHour.values()].sort((a, b) => a.hour - b.hour);
}

/** 站点地图：没下架的品种页路径段。 */
export function perpsSlugs(db: DB): string[] {
  return (
    db
      .prepare(
        "SELECT symbol FROM perps_instruments WHERE COALESCE(settled, 0) = 0 ORDER BY symbol",
      )
      .all() as { symbol: string }[]
  ).map((r) => perpsSlug(r.symbol));
}

/** 管理页状态卡：有几个品种没分到上游的四个品类里（含还没读到品种信息的）。 */
export function readPerpsUncategorized(db: DB): string[] {
  return (
    db
      .prepare(
        "SELECT symbol, category FROM perps_instruments WHERE COALESCE(settled, 0) = 0 ORDER BY symbol",
      )
      .all() as { symbol: string; category: string | null }[]
  )
    .filter((r) => isUncategorized(r.category))
    .map((r) => r.symbol);
}
