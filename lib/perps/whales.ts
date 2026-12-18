import type { DB } from "../db";
import { perpsSlug } from "./board";
import { perpsCategoryOf, type PerpsCategory } from "./categories";
import type { PerpsEventType } from "./events";
import {
  estimateLiquidation,
  parseRiskTiers,
  type RiskTier,
} from "./liquidation";

// 永续大户仓位榜和开平仓事件的读层（Y8，T29）：/perps/whales 页面和它的接口只读这里。全部本地，零上游。
//
// 仓位榜：最近一轮大户仓位（perps_positions 里最大的 round），全站各品种按名义价值从大到小，最多列
// PERPS_WHALES_LIMIT 行；可按品种、方向、最低杠杆过滤（过滤在库里做，matched 是过滤后的总行数）。
// 一个品种这一轮没读到（读失败）就没有它的行：页面写「这一轮有几个品种没读全」。
// 事件：perps_events 最近 24 小时（lib/perps/events.ts 认出来的），新的在前，最多 PERPS_EVENTS_LIMIT 条，
// 跟着品种、方向过滤（杠杆不过滤事件：事件表不存杠杆）。

export const PERPS_WHALES_LIMIT = 300;
export const PERPS_EVENTS_LIMIT = 60;
export const PERPS_EVENTS_WINDOW_SEC = 24 * 3600;
export const PERPS_LEVERAGE_FLOORS = [5, 10, 20] as const;
/** 仓位榜多久没更新算旧（每 5 分钟一轮）。 */
export const PERPS_WHALES_STALE_SEC = 15 * 60;

export interface PerpsWhalesFilter {
  /** 品种 slug（小写 symbol）。 */
  instrument: string | null;
  side: "long" | "short" | null;
  /** 最低杠杆；没读到杠杆的仓位在过滤时不算。 */
  minLeverage: number | null;
}

export function parsePerpsWhalesFilter(q: URLSearchParams): PerpsWhalesFilter {
  const inst = q.get("instrument");
  const side = q.get("side");
  const lev = Number(q.get("lev"));
  return {
    instrument:
      inst && /^[a-z0-9._-]{1,40}$/.test(inst.toLowerCase())
        ? inst.toLowerCase()
        : null,
    side: side === "long" || side === "short" ? side : null,
    minLeverage: (PERPS_LEVERAGE_FLOORS as readonly number[]).includes(lev)
      ? lev
      : null,
  };
}

export function perpsWhalesKey(f: PerpsWhalesFilter): string {
  return `${f.instrument ?? ""}|${f.side ?? ""}|${f.minLeverage ?? ""}`;
}

export interface PerpsWhaleRow {
  account: string;
  slug: string;
  display: string;
  category: PerpsCategory;
  side: "long" | "short";
  /** 上游榜上这个品种里的名次。 */
  rank: number | null;
  size: number | null;
  leverage: number | null;
  entryPrice: number | null;
  markPrice: number | null;
  notional: number | null;
  unrealizedPnl: number | null;
  /** 估算清算价（T31，lib/perps/liquidation.ts）；杠杆或开仓价读不到是 null。 */
  liqPrice: number | null;
}

export interface PerpsEventRow {
  ts: number;
  slug: string;
  display: string;
  account: string;
  type: PerpsEventType;
  side: "long" | "short";
  sizeBefore: number | null;
  sizeAfter: number | null;
  notional: number | null;
  price: number | null;
}

export interface PerpsWhalesView {
  updatedAt: number;
  filter: PerpsWhalesFilter;
  /** 最近一轮仓位的时刻；null 是还没有。 */
  round: number | null;
  stale: boolean;
  /** 最近一轮：读全的品种数 / 记了读取的品种数（还没有读取记录时都是 null）。 */
  readsOk: number | null;
  readsTotal: number | null;
  instruments: { slug: string; display: string }[];
  rows: PerpsWhaleRow[];
  /** 过滤后一共几行（rows 最多 PERPS_WHALES_LIMIT）。 */
  matched: number;
  longUsd: number;
  shortUsd: number;
  events: PerpsEventRow[];
  /** 事件表最早一条的时刻：本站从这时开始认事件。 */
  eventsSince: number | null;
}

interface InstMeta {
  instrument_id: number;
  symbol: string;
  display_symbol: string | null;
  base_asset: string | null;
  category: string | null;
  mark_price: number | null;
  settled: number | null;
  max_leverage: number | null;
  risk_tiers: string | null;
}

export function readPerpsWhales(
  db: DB,
  nowSec: number,
  filter: PerpsWhalesFilter,
): PerpsWhalesView {
  const insts = (
    db
      .prepare(
        "SELECT instrument_id, symbol, display_symbol, base_asset, category, mark_price, settled, max_leverage, risk_tiers FROM perps_instruments",
      )
      .all() as InstMeta[]
  ).filter((r) => r.settled !== 1);
  const byId = new Map(insts.map((r) => [r.instrument_id, r]));
  const tierCache = new Map<number, RiskTier[]>();
  const tiersOf = (m: InstMeta) => {
    let t = tierCache.get(m.instrument_id);
    if (!t) tierCache.set(m.instrument_id, (t = parseRiskTiers(m.risk_tiers)));
    return t;
  };
  const pick = filter.instrument
    ? insts.find((r) => perpsSlug(r.symbol) === filter.instrument)
    : null;
  const roundRow = db
    .prepare("SELECT MAX(round) AS r FROM perps_positions")
    .get() as { r: number | null };
  const round = roundRow.r ?? null;

  const where: string[] = ["round = ?", "side IN ('long', 'short')"];
  const args: (number | string)[] = [round ?? -1];
  if (filter.instrument) {
    where.push("instrument_id = ?");
    args.push(pick ? pick.instrument_id : -1);
  }
  if (filter.side) {
    where.push("side = ?");
    args.push(filter.side);
  }
  if (filter.minLeverage != null) {
    where.push("leverage >= ?");
    args.push(filter.minLeverage);
  }
  const live = insts.map((r) => r.instrument_id);
  where.push(
    live.length ? `instrument_id IN (${live.join(",")})` : "instrument_id = -1",
  );
  const w = where.join(" AND ");
  const sums = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN side = 'long' THEN notional ELSE 0 END) AS l,
              SUM(CASE WHEN side = 'short' THEN notional ELSE 0 END) AS s
       FROM perps_positions WHERE ${w}`,
    )
    .get(...args) as { n: number; l: number | null; s: number | null };
  const rows = (
    db
      .prepare(
        `SELECT instrument_id, account, side, rank, size, entry_price, notional, unrealized_pnl, leverage
         FROM perps_positions WHERE ${w}
         ORDER BY notional DESC NULLS LAST, account LIMIT ?`,
      )
      .all(...args, PERPS_WHALES_LIMIT) as {
      instrument_id: number;
      account: string;
      side: "long" | "short";
      rank: number | null;
      size: number | null;
      entry_price: number | null;
      notional: number | null;
      unrealized_pnl: number | null;
      leverage: number | null;
    }[]
  ).map((p): PerpsWhaleRow => {
    const m = byId.get(p.instrument_id)!;
    return {
      account: p.account,
      slug: perpsSlug(m.symbol),
      display: m.display_symbol ?? m.symbol,
      category: perpsCategoryOf(m.category, m.base_asset),
      side: p.side,
      rank: p.rank,
      size: p.size,
      leverage: p.leverage,
      entryPrice: p.entry_price,
      markPrice: m.mark_price,
      notional: p.notional,
      unrealizedPnl: p.unrealized_pnl,
      liqPrice: estimateLiquidation(
        {
          side: p.side,
          entryPrice: p.entry_price,
          notional: p.notional,
          leverage: p.leverage,
        },
        { maxLeverage: m.max_leverage, riskTiers: tiersOf(m) },
      ),
    };
  });

  const reads =
    round == null
      ? null
      : (db
          .prepare(
            "SELECT COUNT(*) AS n, SUM(ok) AS ok FROM perps_position_reads WHERE round = ?",
          )
          .get(round) as { n: number; ok: number | null });

  const ew: string[] = ["ts >= ?"];
  const eargs: (number | string)[] = [nowSec - PERPS_EVENTS_WINDOW_SEC];
  if (filter.instrument) {
    ew.push("instrument_id = ?");
    eargs.push(pick ? pick.instrument_id : -1);
  }
  if (filter.side) {
    ew.push("side = ?");
    eargs.push(filter.side);
  }
  const events = (
    db
      .prepare(
        `SELECT ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price
         FROM perps_events WHERE ${ew.join(" AND ")}
         ORDER BY ts DESC, notional DESC NULLS LAST, account LIMIT ?`,
      )
      .all(...eargs, PERPS_EVENTS_LIMIT) as {
      ts: number;
      instrument_id: number;
      symbol: string;
      account: string;
      type: PerpsEventType;
      side: "long" | "short";
      size_before: number | null;
      size_after: number | null;
      notional: number | null;
      price: number | null;
    }[]
  ).map(
    (e): PerpsEventRow => ({
      ts: e.ts,
      slug: perpsSlug(e.symbol),
      display: byId.get(e.instrument_id)?.display_symbol ?? e.symbol,
      account: e.account,
      type: e.type,
      side: e.side,
      sizeBefore: e.size_before,
      sizeAfter: e.size_after,
      notional: e.notional,
      price: e.price,
    }),
  );
  const since = db.prepare("SELECT MIN(ts) AS t FROM perps_events").get() as {
    t: number | null;
  };

  return {
    updatedAt: nowSec,
    filter,
    round,
    stale: round == null || nowSec - round > PERPS_WHALES_STALE_SEC,
    readsOk: reads && reads.n > 0 ? (reads.ok ?? 0) : null,
    readsTotal: reads && reads.n > 0 ? reads.n : null,
    instruments: insts
      .map((r) => ({
        slug: perpsSlug(r.symbol),
        display: r.display_symbol ?? r.symbol,
      }))
      .sort((a, b) => a.display.localeCompare(b.display)),
    rows,
    matched: sums.n,
    longUsd: sums.l ?? 0,
    shortUsd: sums.s ?? 0,
    events,
    eventsSince: since.t ?? null,
  };
}
