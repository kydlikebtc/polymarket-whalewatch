import type { DB } from "../db";
import {
  PerpsRateLimited,
  type PerpsPortfolio,
  type PerpsPortfolioPosition,
} from "./client";
import { perpsSlug } from "./board";
import { estimateLiquidation, parseRiskTiers } from "./liquidation";
import { portfolioBudget } from "./portfolioBudget";
import type { PerpsEventType } from "./events";
import type { PerpsEventRow } from "./whales";

// 永续钱包页（Y10，T32）：任意地址的永续持仓和本站记下的东西。
//
// - 当前仓位和权益：打开时按需读上游 info/portfolio?address=（权重 5，12-18 网页读取实读过两个地址）。结果在进程里缓存
//   5 分钟；缓存没有时才向全站预算（lib/perps/portfolioBudget.ts，每分钟 30 次，和 T30 的误报核对共用，钱包页
//   排在前面）拿一次。拿不到预算：不读，页面接口回 429 和 Retry-After，页面照样显示本站已有的东西，写「稍后再试」。
// - 上游的公开持仓有每个仓位的杠杆（12-18 实读才知道，文档没写），没有清算价。估算清算价用 T31 的公式（开仓价、
//   仓位杠杆、品种分档的最高杠杆）本站算，页面带清算说明。名义价值 = |数量| × 本站最新的标记价，也是本站算的。
// - 上游回答里的 coverage 说这次缺了哪些品种的持仓时，页面写明「这些品种这次没读到」，不当作没有仓位。
// - 本站已有的：这个地址最近 90 天的开平仓事件（perps_events，最多 100 条）、周盈亏榜上的名次和最近 60 天的名次
//   （perps_leaderboard_day）。上游读不到时这些照常显示。
// - 地址只收以太坊地址格式（0x + 40 位十六进制），一律小写。同一个地址在预测盘的钱包表（wallet_stats）里有记录时
//   给预测盘钱包页的链接；地址对得上不等于是同一个人（T33 的调研卡给重合数）。

export const PERPS_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
export const PERPS_WALLET_CACHE_SEC = 300;
export const PERPS_WALLET_EVENTS_DAYS = 90;
export const PERPS_WALLET_EVENTS_LIMIT = 100;
export const PERPS_WALLET_RANK_DAYS = 60;
/** 缓存最多存几个地址（超了先丢最早读的）。 */
const CACHE_MAX = 500;
/** 网页读到 429 以后多久不再读（引擎自己的退避写在 perps_run 里，这里另记一份只管网页）。 */
const WEB_BACKOFF_SEC = 60;

export function parsePerpsAddress(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  return PERPS_ADDRESS_RE.test(s) ? s.toLowerCase() : null;
}

export interface PerpsWalletPosition {
  instrumentId: number | null;
  /** 品种页的路径段；本站不认识这个品种时是 null。 */
  slug: string | null;
  display: string;
  side: "long" | "short" | null;
  /** 数量（绝对值）。 */
  size: number | null;
  entryPrice: number | null;
  unrealizedPnl: number | null;
  returnOnEquity: number | null;
  /** 本站最新的标记价。 */
  markPrice: number | null;
  /** |数量| × 本站最新的标记价（本站算的）。 */
  notional: number | null;
  /** 上游给的仓位杠杆。 */
  leverage: number | null;
  /** 本站估算的清算价（T31 的公式）；杠杆或开仓价读不到是 null。 */
  liqPrice: number | null;
}

/** 上游说这次回答缺了东西（coverage）。 */
export interface PerpsWalletCoverageGap {
  /** 上游说这次没拿到品种元数据：整份持仓可能不全。 */
  metadata: boolean;
  /** 这次没读到持仓的品种（本站认识的写名字，不认识的写编号）。 */
  instruments: string[];
}

export type PerpsWalletUnavailable = "budget" | "backoff" | "upstream";

export interface PerpsWalletBoard {
  day: string;
  rank: number;
  pnl: number | null;
  roi: number | null;
  notional: number | null;
  accountValue: number | null;
}

export interface PerpsWalletView {
  address: string;
  updatedAt: number;
  /** 上游的持仓；读不到是 null（看 unavailable）。 */
  equity: number | null;
  /** 上游给的时刻（秒）。 */
  upstreamAt: number | null;
  positions: PerpsWalletPosition[] | null;
  /** 上游说这次缺了什么；没缺、或者没读到持仓是 null。 */
  coverageGap: PerpsWalletCoverageGap | null;
  /** 本站读上游的时刻（缓存里的就是当时读的时刻）。 */
  readAt: number | null;
  cached: boolean;
  unavailable: PerpsWalletUnavailable | null;
  retryAfterSec: number | null;
  error: string | null;
  events: PerpsEventRow[];
  /** 最近一天周盈亏榜上的名次；不在前 500 名或还没存过是 null。 */
  board: PerpsWalletBoard | null;
  /** 最近一次存榜的日子（不管在不在榜上）。 */
  boardDay: string | null;
  rankHistory: { day: string; rank: number }[];
  /** 预测盘钱包表里有这个地址。 */
  inPrediction: boolean;
}

interface CacheEntry {
  at: number;
  portfolio: PerpsPortfolio;
}

export class PerpsWalletCache {
  private readonly map = new Map<string, CacheEntry>();
  pausedUntil = 0;
  get(address: string, nowSec: number): CacheEntry | null {
    const e = this.map.get(address);
    if (!e) return null;
    if (nowSec - e.at >= PERPS_WALLET_CACHE_SEC) {
      this.map.delete(address);
      return null;
    }
    return e;
  }
  set(address: string, entry: CacheEntry): void {
    this.map.delete(address);
    this.map.set(address, entry);
    while (this.map.size > CACHE_MAX) {
      const first = this.map.keys().next().value;
      if (first === undefined) break;
      this.map.delete(first);
    }
  }
}

const sharedCache = new PerpsWalletCache();

export interface PerpsWalletDeps {
  /** 读上游（缺省走进程共用的闸门）。 */
  read: (address: string) => Promise<PerpsPortfolio>;
  /** 向全站预算拿一次。 */
  take?: () => boolean;
  retryAfterSec?: () => number;
  nowSec?: number;
  cache?: PerpsWalletCache;
  /** 引擎的退避：perps_run.nextAllowedAt 还没到就不读。 */
  engineNextAllowedAt?: number | null;
}

interface InstMeta {
  instrument_id: number;
  symbol: string;
  display_symbol: string | null;
  mark_price: number | null;
  max_leverage: number | null;
  risk_tiers: string | null;
}

function readInstMeta(db: DB): InstMeta[] {
  return db
    .prepare(
      "SELECT instrument_id, symbol, display_symbol, mark_price, max_leverage, risk_tiers FROM perps_instruments",
    )
    .all() as InstMeta[];
}

function coverageGapOf(
  insts: readonly InstMeta[],
  p: PerpsPortfolio,
): PerpsWalletCoverageGap | null {
  const c = p.coverage;
  if (!c) return null;
  if (c.metadataAvailable !== false && c.missingInstrumentIds.length === 0)
    return null;
  const byId = new Map(insts.map((i) => [i.instrument_id, i]));
  return {
    metadata: c.metadataAvailable === false,
    instruments: c.missingInstrumentIds.map((id) => {
      const i = byId.get(id);
      return i ? (i.display_symbol ?? i.symbol) : `#${id}`;
    }),
  };
}

function shapePositions(
  insts: readonly InstMeta[],
  positions: readonly PerpsPortfolioPosition[],
): PerpsWalletPosition[] {
  const byId = new Map(insts.map((i) => [i.instrument_id, i]));
  const bySymbol = new Map(insts.map((i) => [i.symbol.toUpperCase(), i]));
  return positions
    .filter((p) => p.size == null || p.size !== 0)
    .map((p) => {
      const inst =
        (p.instrumentId != null ? byId.get(p.instrumentId) : undefined) ??
        (p.symbol ? bySymbol.get(p.symbol.toUpperCase()) : undefined);
      const size = p.size == null ? null : Math.abs(p.size);
      const mark = inst?.mark_price ?? null;
      const side =
        p.size == null
          ? null
          : p.size > 0
            ? ("long" as const)
            : ("short" as const);
      const notional = size != null && mark != null ? size * mark : null;
      return {
        instrumentId: p.instrumentId ?? inst?.instrument_id ?? null,
        slug: inst ? perpsSlug(inst.symbol) : null,
        display: inst?.display_symbol ?? inst?.symbol ?? p.symbol ?? "?",
        side,
        size,
        entryPrice: p.entryPrice,
        unrealizedPnl: p.unrealizedPnl,
        returnOnEquity: p.returnOnEquity,
        markPrice: mark,
        notional,
        leverage: p.leverage ?? null,
        liqPrice:
          side == null
            ? null
            : estimateLiquidation(
                {
                  side,
                  entryPrice: p.entryPrice,
                  notional,
                  leverage: p.leverage ?? null,
                },
                {
                  maxLeverage: inst?.max_leverage ?? null,
                  riskTiers: parseRiskTiers(inst?.risk_tiers),
                },
              ),
      };
    })
    .sort((a, b) => (b.notional ?? -1) - (a.notional ?? -1));
}

/** 本站已有的东西（不碰上游）。 */
export function readPerpsWalletLocal(
  db: DB,
  address: string,
  nowSec: number,
): Pick<
  PerpsWalletView,
  "events" | "board" | "boardDay" | "rankHistory" | "inPrediction"
> {
  const insts = db
    .prepare("SELECT instrument_id, display_symbol FROM perps_instruments")
    .all() as { instrument_id: number; display_symbol: string | null }[];
  const disp = new Map(insts.map((i) => [i.instrument_id, i.display_symbol]));
  const events = (
    db
      .prepare(
        `SELECT ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price
         FROM perps_events WHERE account = ? AND ts >= ? ORDER BY ts DESC, symbol LIMIT ?`,
      )
      .all(
        address,
        nowSec - PERPS_WALLET_EVENTS_DAYS * 86_400,
        PERPS_WALLET_EVENTS_LIMIT,
      ) as {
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
  ).map((e) => ({
    ts: e.ts,
    slug: perpsSlug(e.symbol),
    display: disp.get(e.instrument_id) ?? e.symbol,
    account: e.account,
    type: e.type,
    side: e.side,
    sizeBefore: e.size_before,
    sizeAfter: e.size_after,
    notional: e.notional,
    price: e.price,
  }));
  const lastDay = (
    db.prepare("SELECT MAX(day) AS d FROM perps_leaderboard_day").get() as {
      d: string | null;
    }
  ).d;
  const b = lastDay
    ? (db
        .prepare(
          "SELECT day, rank, pnl, roi, notional, account_value FROM perps_leaderboard_day WHERE day = ? AND account = ?",
        )
        .get(lastDay, address) as
        | {
            day: string;
            rank: number;
            pnl: number | null;
            roi: number | null;
            notional: number | null;
            account_value: number | null;
          }
        | undefined)
    : undefined;
  const since = new Date((nowSec - PERPS_WALLET_RANK_DAYS * 86_400) * 1000)
    .toISOString()
    .slice(0, 10);
  const rankHistory = db
    .prepare(
      "SELECT day, rank FROM perps_leaderboard_day WHERE account = ? AND day >= ? ORDER BY day",
    )
    .all(address, since) as { day: string; rank: number }[];
  let inPrediction = false;
  try {
    inPrediction =
      db.prepare("SELECT 1 FROM wallet_stats WHERE wallet = ?").get(address) !==
      undefined;
  } catch {
    inPrediction = false;
  }
  return {
    events,
    board: b
      ? {
          day: b.day,
          rank: b.rank,
          pnl: b.pnl,
          roi: b.roi,
          notional: b.notional,
          accountValue: b.account_value,
        }
      : null,
    boardDay: lastDay,
    rankHistory,
    inPrediction,
  };
}

export async function readPerpsWallet(
  db: DB,
  address: string,
  deps: PerpsWalletDeps,
): Promise<PerpsWalletView> {
  const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const cache = deps.cache ?? sharedCache;
  const local = readPerpsWalletLocal(db, address, now);
  const base: PerpsWalletView = {
    address,
    updatedAt: now,
    equity: null,
    upstreamAt: null,
    positions: null,
    coverageGap: null,
    readAt: null,
    cached: false,
    unavailable: null,
    retryAfterSec: null,
    error: null,
    ...local,
  };
  const fromEntry = (e: CacheEntry, cached: boolean): PerpsWalletView => {
    const insts = readInstMeta(db);
    return {
      ...base,
      equity: e.portfolio.equity,
      upstreamAt: e.portfolio.atSec,
      positions: shapePositions(insts, e.portfolio.positions),
      coverageGap: coverageGapOf(insts, e.portfolio),
      readAt: e.at,
      cached,
    };
  };
  const hit = cache.get(address, now);
  if (hit) return fromEntry(hit, true);
  const paused = Math.max(cache.pausedUntil, deps.engineNextAllowedAt ?? 0);
  if (paused > now)
    return { ...base, unavailable: "backoff", retryAfterSec: paused - now };
  const take = deps.take ?? (() => portfolioBudget.take("page"));
  if (!take()) {
    return {
      ...base,
      unavailable: "budget",
      retryAfterSec: deps.retryAfterSec?.() ?? portfolioBudget.retryAfterSec(),
    };
  }
  try {
    const portfolio = await deps.read(address);
    const entry = { at: now, portfolio };
    cache.set(address, entry);
    return fromEntry(entry, false);
  } catch (e) {
    if (e instanceof PerpsRateLimited) {
      const wait = Math.max(WEB_BACKOFF_SEC, e.retryAfterSec ?? 0);
      cache.pausedUntil = now + wait;
      return { ...base, unavailable: "backoff", retryAfterSec: wait };
    }
    return {
      ...base,
      unavailable: "upstream",
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * 本站的永续表里见过这个地址没有（预测盘钱包页给永续钱包页的链接用，T32）：开平仓事件、最近的大户仓位、
 * 每天存的周盈亏榜，任何一张里有就算。只读本地，不碰上游。
 */
export function perpsKnowsAddress(db: DB, address: string): boolean {
  const a = address.toLowerCase();
  for (const sql of [
    "SELECT 1 FROM perps_events WHERE account = ? LIMIT 1",
    "SELECT 1 FROM perps_leaderboard_day WHERE account = ? LIMIT 1",
    "SELECT 1 FROM perps_positions WHERE account = ? LIMIT 1",
  ]) {
    try {
      if (db.prepare(sql).get(a) !== undefined) return true;
    } catch {
      // 表还没建（很旧的库）：当没见过。
    }
  }
  return false;
}
