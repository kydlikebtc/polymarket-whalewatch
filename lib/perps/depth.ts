import type { DB } from "../db";
import {
  epochSec,
  getPerpsJson,
  num,
  perpsApiUrl,
  PerpsRateLimited,
  type PerpsFetcher,
} from "./client";

// 永续品种页的「盘口深度（近 7 天）」（Z8，2026-12-18）：打开品种页时按需读上游 info/book-depth，
// interval=1h、近 7 天（168 个整点小时加上正在走的这一小时，一次请求）。
//
// 上游（12-18 文档和网页读取实读 BTC）：每 30 秒拍一次盘口，一小时取平均（samples 是这一小时的快照数，满的
// 是 120）；每条有 mid、spread_bps 和 bid_depth / ask_depth（离中间价 5 / 10 / 20 / 50 / 100 bp 内的挂单
// 名义额，报价币，都是十进制字符串）；这一小时没有一次两边都有挂单的快照时 mid、价差和各档都是 null。外层是
// {data, more}，一次最多 1,000 条、31 天，历史从 2026-05-05 起。请求权重 10（2 秒内的缓存命中算 1）。
//
// 本站不存表：结果在进程里按品种缓存 30 分钟；缓存没有时才向全站预算拿一次（每分钟 6 次，即 60 权重，引擎和
// 网站在同一个进程里，进程内的计数就是全站的），过进程共用的 250 毫秒闸门。拿不到预算、引擎在 429 退避、或者
// 网页自己刚碰到 429（停 60 秒）：不读，页面写「稍后再试」。同一个品种同时来几个人只读一次。

export const DEPTH_BANDS = ["5", "10", "20", "50", "100"] as const;
export type DepthBandKey = (typeof DEPTH_BANDS)[number];
export const PERPS_DEPTH_HOURS = 168;
export const PERPS_DEPTH_CACHE_SEC = 1800;
export const PERPS_DEPTH_PER_MIN = 6;
/** 一小时满的快照数（每 30 秒一张）。 */
export const DEPTH_SAMPLES_PER_HOUR = 120;
/** 缓存最多存几个品种（超了先丢最早读的）。 */
const CACHE_MAX = 200;
/** 网页读到 429 以后多久不再读。 */
const WEB_BACKOFF_SEC = 60;

export type DepthBands = Record<DepthBandKey, number | null>;

export interface PerpsDepthPoint {
  /** 这一小时的开始（秒）。 */
  t: number;
  /** 这一小时的快照数；满的是 120。 */
  samples: number | null;
  mid: number | null;
  spreadBps: number | null;
  /** 离中间价各档以内的买盘挂单名义额（美元）；这一小时没有两边都有挂单的快照时是 null。 */
  bid: DepthBands | null;
  ask: DepthBands | null;
}

function parseBands(v: unknown): DepthBands | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out = Object.fromEntries(
    DEPTH_BANDS.map((k) => [k, num(o[k])]),
  ) as DepthBands;
  return DEPTH_BANDS.some((k) => out[k] != null) ? out : null;
}

/** 上游回答 → 按时间排好的点。外层可以是 {data} 或数组；读不到时刻的行丢掉，同一小时只留一行。 */
export function parseBookDepth(json: unknown): PerpsDepthPoint[] {
  const rows = Array.isArray(json)
    ? json
    : json && typeof json === "object"
      ? (json as { data?: unknown }).data
      : null;
  if (!Array.isArray(rows)) throw new Error("perps book-depth: 没有 data");
  const byT = new Map<number, PerpsDepthPoint>();
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const t = epochSec(o.timestamp);
    if (t == null) continue;
    byT.set(t, {
      t,
      samples: num(o.samples),
      mid: num(o.mid),
      spreadBps: num(o.spread_bps),
      bid: parseBands(o.bid_depth),
      ask: parseBands(o.ask_depth),
    });
  }
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

export async function fetchPerpsBookDepth(
  instrumentId: number,
  startMs: number,
  deps: { fetcher?: PerpsFetcher } = {},
): Promise<PerpsDepthPoint[]> {
  const url = perpsApiUrl("book-depth", {
    instrument_id: instrumentId,
    interval: "1h",
    start_timestamp: startMs,
  });
  return parseBookDepth(await getPerpsJson(url, deps.fetcher));
}

// ------------------------------------------------------------------ 预算和缓存

/** 全站每分钟几次（进程内计数）。 */
export class DepthBudget {
  private minute = -1;
  private used = 0;

  constructor(private readonly perMin = PERPS_DEPTH_PER_MIN) {}

  private roll(nowMs: number) {
    const m = Math.floor(nowMs / 60_000);
    if (m !== this.minute) {
      this.minute = m;
      this.used = 0;
    }
  }

  take(nowMs = Date.now()): boolean {
    this.roll(nowMs);
    if (this.used >= this.perMin) return false;
    this.used++;
    return true;
  }

  usedThisMinute(nowMs = Date.now()): number {
    this.roll(nowMs);
    return this.used;
  }

  retryAfterSec(nowMs = Date.now()): number {
    return 60 - Math.floor((nowMs % 60_000) / 1000);
  }
}

export const depthBudget = new DepthBudget();

interface DepthEntry {
  at: number;
  points: PerpsDepthPoint[];
}

export class DepthCache {
  private readonly map = new Map<number, DepthEntry>();
  readonly inflight = new Map<number, Promise<DepthEntry>>();
  /** 网页碰到 429 以后到这个时刻之前不读。 */
  pausedUntil = 0;

  get(id: number, nowSec: number): DepthEntry | null {
    const e = this.map.get(id);
    if (!e) return null;
    if (nowSec - e.at >= PERPS_DEPTH_CACHE_SEC) {
      this.map.delete(id);
      return null;
    }
    return e;
  }

  set(id: number, e: DepthEntry): void {
    this.map.delete(id);
    this.map.set(id, e);
    while (this.map.size > CACHE_MAX) {
      const first = this.map.keys().next().value;
      if (first === undefined) break;
      this.map.delete(first);
    }
  }
}

const sharedCache = new DepthCache();

// ------------------------------------------------------------------ 读

export type DepthUnavailable = "budget" | "backoff" | "upstream" | "not_open";

export interface PerpsDepthView {
  instrumentId: number;
  slug: string;
  display: string;
  updatedAt: number;
  /** 窗口：from 是 7 天前那个整点，to 是这一小时的结束（都是秒）。 */
  from: number;
  to: number;
  /** null = 这次没读到（看 unavailable）。 */
  points: PerpsDepthPoint[] | null;
  /** 这份读数是什么时候向上游读的。 */
  readAt: number | null;
  cached: boolean;
  unavailable: DepthUnavailable | null;
  retryAfterSec: number | null;
  error: string | null;
}

export interface PerpsDepthDeps {
  read: (instrumentId: number, startMs: number) => Promise<PerpsDepthPoint[]>;
  nowSec?: number;
  cache?: DepthCache;
  take?: () => boolean;
  retryAfterSec?: () => number;
  /** 引擎的 429 退避到什么时候（perps_run.nextAllowedAt）。 */
  engineNextAllowedAt?: number | null;
}

/**
 * 一个品种近 7 天的盘口深度。认不出来的品种（或者已下架）给 null。还没开盘的不读上游。缓存有就用缓存；没有就
 * 拿一次预算读上游，读到的进缓存，失败不进缓存。
 */
export async function readPerpsDepth(
  db: DB,
  slug: string,
  deps: PerpsDepthDeps,
): Promise<PerpsDepthView | null> {
  const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const inst = db
    .prepare(
      "SELECT instrument_id, symbol, display_symbol, settled, opens_at FROM perps_instruments WHERE lower(symbol) = ?",
    )
    .get(slug.trim().toLowerCase()) as
    | {
        instrument_id: number;
        symbol: string;
        display_symbol: string | null;
        settled: number | null;
        opens_at: number | null;
      }
    | undefined;
  if (!inst || inst.settled === 1) return null;
  const hour = Math.floor(now / 3600) * 3600;
  const from = hour - PERPS_DEPTH_HOURS * 3600;
  const base: PerpsDepthView = {
    instrumentId: inst.instrument_id,
    slug: inst.symbol.trim().toLowerCase(),
    display: inst.display_symbol ?? inst.symbol,
    updatedAt: now,
    from,
    to: hour + 3600,
    points: null,
    readAt: null,
    cached: false,
    unavailable: null,
    retryAfterSec: null,
    error: null,
  };
  if (inst.opens_at != null && inst.opens_at > now)
    return { ...base, unavailable: "not_open" };
  const cache = deps.cache ?? sharedCache;
  const fromEntry = (e: DepthEntry, cached: boolean): PerpsDepthView => ({
    ...base,
    points: e.points.filter((p) => p.t >= from && p.t < hour + 3600),
    readAt: e.at,
    cached,
  });
  const id = inst.instrument_id;
  const hit = cache.get(id, now);
  if (hit) return fromEntry(hit, true);
  const pending = cache.inflight.get(id);
  if (pending) {
    try {
      return fromEntry(await pending, true);
    } catch {
      // 那一次失败了：下面自己再判一遍。
    }
  }
  const paused = Math.max(cache.pausedUntil, deps.engineNextAllowedAt ?? 0);
  if (paused > now)
    return { ...base, unavailable: "backoff", retryAfterSec: paused - now };
  const take = deps.take ?? (() => depthBudget.take());
  if (!take())
    return {
      ...base,
      unavailable: "budget",
      retryAfterSec: deps.retryAfterSec?.() ?? depthBudget.retryAfterSec(),
    };
  const job = deps
    .read(id, from * 1000)
    .then((points) => ({ at: now, points }));
  cache.inflight.set(id, job);
  try {
    const entry = await job;
    cache.set(id, entry);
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
  } finally {
    if (cache.inflight.get(id) === job) cache.inflight.delete(id);
  }
}
