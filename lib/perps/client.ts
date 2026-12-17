// Polymarket 永续的公开行情接口（Y5，T6，2026-12-17）。四个读取函数：品种行情 tickers、单个品种的大户
// 仓位 largest-positions、全站统计 exchange-stats、盈利榜 leaderboard。
//
// 主机 api.perpetuals.polymarket.com/v1/info，公开、不要鉴权。开发容器连不上这台主机，形状来自 12-17
// 读到的文档和网页抓取，再由金丝雀探针 perps-loop 在 GitHub 运行机上核对（只在 PR 上跑）。所以解析
// 一律宽松：数字可以是字符串，外层可以是数组或带 data / rows 的对象，读不到的格子给 null，不给 0。
//
// 429 不重试：抛 PerpsRateLimited，由调用方决定这一轮停下（T7 的循环把下一轮间隔加倍）。5xx 和网络
// 错误重试一次。

export const PERPS_API = "https://api.perpetuals.polymarket.com/v1/info";
export const PERPS_LABEL = "perps";
/** largest-positions 一页要多少行：上游只接受 1–100（运行机 12-17：limit=1000 回 400「limit must be between 1 and 100」）。 */
export const PERPS_POSITIONS_PAGE = 100;
/** 一个品种最多翻几页：文档说每个品种只给前 1,000 名，100 一页正好 10 页。 */
export const PERPS_POSITIONS_MAX_PAGES = 10;
/**
 * 两次请求之间的间隔，毫秒。运行机 12-17：不留间隔连发，第 21 个请求（约 3.5 秒内）回 429，响应头只有
 * retry-after: 1，没有别的限流字段。
 */
export const PERPS_GAP_MS = 250;

export type PerpsFetcher = (url: string) => Promise<Response>;
export type PerpsRow = Record<string, unknown>;

export class PerpsRateLimited extends Error {
  constructor(
    readonly route: string,
    readonly retryAfterSec: number | null,
  ) {
    super(
      `perps ${route} 429${retryAfterSec != null ? ` (retry-after ${retryAfterSec}s)` : ""}`,
    );
    this.name = "PerpsRateLimited";
  }
}

export class PerpsHttpError extends Error {
  constructor(
    readonly route: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`perps ${route} ${status}${body ? `: ${body.slice(0, 200)}` : ""}`);
    this.name = "PerpsHttpError";
  }
}

export function perpsApiUrl(
  path: string,
  params: Record<string, string | number | null | undefined> = {},
): string {
  const q = Object.entries(params)
    .filter(([, v]) => v != null && v !== "")
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
    )
    .join("&");
  return `${PERPS_API}/${path}${q ? `?${q}` : ""}`;
}

const routeOf = (url: string): string =>
  new URL(url).pathname.replace(/^\/v1\/info\//, "");

export const defaultPerpsFetcher: PerpsFetcher = async (url) => {
  let last: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15_000),
        headers: { accept: "application/json" },
      });
      if (res.status >= 500 && i === 0) {
        last = new Error(`HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      return res;
    } catch (e) {
      last = e;
      if (i === 0) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
};

export async function getPerpsJson(
  url: string,
  fetcher: PerpsFetcher = defaultPerpsFetcher,
): Promise<unknown> {
  const res = await fetcher(url);
  const route = routeOf(url);
  if (res.status === 429) {
    const ra = Number(res.headers.get("retry-after"));
    throw new PerpsRateLimited(
      route,
      Number.isFinite(ra) && ra > 0 ? ra : null,
    );
  }
  const text = await res.text();
  if (!res.ok) throw new PerpsHttpError(route, res.status, text);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`perps ${route}: 不是 JSON`);
  }
}

// ------------------------------------------------------------------ 解析

/** 数字或数字字符串 → 有限数；别的 → null。 */
export function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 时间戳 → 秒。毫秒（> 1e12）除以 1000；ISO 字符串也认。 */
export function epochSec(v: unknown): number | null {
  const n = num(v);
  if (n != null) return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? Math.floor(t / 1000) : null;
  }
  return null;
}

const ARRAY_KEYS = [
  // largest-positions 的外层是 {instrument_id, symbol, timestamp, total, entries}（运行机 12-17）。
  "entries",
  "data",
  "rows",
  "items",
  "result",
  "results",
  "positions",
  "tickers",
  "instruments",
  "leaderboard",
] as const;

/** 外层是数组就是它；是对象就找第一个约定名字下的数组（再往下一层 data 也找）。 */
export function rowsOf(body: unknown): PerpsRow[] | null {
  if (Array.isArray(body))
    return body.filter((r) => r && typeof r === "object") as PerpsRow[];
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  for (const k of ARRAY_KEYS) {
    if (Array.isArray(o[k])) return rowsOf(o[k]);
  }
  if (o.data && typeof o.data === "object") return rowsOf(o.data);
  return null;
}

/** 外层的 total（也找 data.total）。 */
export function totalOf(body: unknown): number | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const o = body as Record<string, unknown>;
  return (
    num(o.total) ??
    (o.data && typeof o.data === "object" ? totalOf(o.data) : null)
  );
}

export interface PerpsTicker {
  instrumentId: number;
  symbol: string;
  indexPrice: number | null;
  markPrice: number | null;
  lastPrice: number | null;
  midPrice: number | null;
  /** 合约数。 */
  openInterest: number | null;
  /** 合约数 × 标记价。 */
  openInterestUsd: number | null;
  longCount: number | null;
  shortCount: number | null;
  /** 每小时的资金费率（小数，0.0001 = 0.01%）。 */
  fundingRate: number | null;
  nextFundingSec: number | null;
  atSec: number | null;
}

export function parseTicker(r: PerpsRow): PerpsTicker | null {
  const id = num(r.instrument_id ?? r.instrumentId ?? r.id);
  const symbol = r.symbol ?? r.name;
  if (
    id == null ||
    !Number.isInteger(id) ||
    typeof symbol !== "string" ||
    symbol === ""
  ) {
    return null;
  }
  const mark = num(r.mark_price ?? r.markPrice);
  const oi = num(r.open_interest ?? r.openInterest);
  return {
    instrumentId: id,
    symbol,
    indexPrice: num(r.index_price ?? r.indexPrice),
    markPrice: mark,
    lastPrice: num(r.last_price ?? r.lastPrice),
    midPrice: num(r.mid_price ?? r.midPrice),
    openInterest: oi,
    openInterestUsd: oi != null && mark != null ? oi * mark : null,
    longCount: num(r.long_count ?? r.longCount),
    shortCount: num(r.short_count ?? r.shortCount),
    fundingRate: num(r.funding_rate ?? r.fundingRate),
    nextFundingSec: epochSec(
      r.next_funding ?? r.nextFunding ?? r.next_funding_time,
    ),
    atSec: epochSec(r.timestamp ?? r.ts ?? r.time),
  };
}

export type PerpsSide = "long" | "short";

export function sideOf(v: unknown, size: number | null): PerpsSide | null {
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s === "long" || s === "buy" || s === "b") return "long";
    if (s === "short" || s === "sell" || s === "s" || s === "a") return "short";
  }
  if (size != null && size !== 0) return size > 0 ? "long" : "short";
  return null;
}

export interface PerpsPosition {
  rank: number | null;
  account: string;
  side: PerpsSide | null;
  /** 合约数，取绝对值；方向看 side。 */
  size: number | null;
  entryPrice: number | null;
  notional: number | null;
  unrealizedPnl: number | null;
  leverage: number | null;
}

export function parsePosition(r: PerpsRow): PerpsPosition | null {
  const account = r.account ?? r.address ?? r.user;
  if (typeof account !== "string" || account === "") return null;
  const size = num(r.size ?? r.position_size);
  return {
    rank: num(r.rank),
    account: account.toLowerCase(),
    side: sideOf(r.side, size),
    size: size == null ? null : Math.abs(size),
    entryPrice: num(r.entry_price ?? r.entryPrice),
    notional: (() => {
      const n = num(r.notional ?? r.notional_usd);
      return n == null ? null : Math.abs(n);
    })(),
    unrealizedPnl: num(r.unrealized_pnl ?? r.unrealizedPnl),
    leverage: num(r.leverage),
  };
}

export interface PerpsStats {
  volume: number | null;
  openInterest: number | null;
  fees: number | null;
  raw: PerpsRow | null;
}

export function parseStats(body: unknown): PerpsStats {
  const o =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).data &&
        typeof (body as Record<string, unknown>).data === "object" &&
        !Array.isArray((body as Record<string, unknown>).data)
        ? ((body as Record<string, unknown>).data as PerpsRow)
        : (body as PerpsRow)
      : null;
  if (!o) return { volume: null, openInterest: null, fees: null, raw: null };
  return {
    volume: num(o.volume ?? o.total_volume ?? o.volume_usd),
    openInterest: num(o.open_interest ?? o.openInterest),
    fees: num(o.fees ?? o.total_fees ?? o.fees_usd),
    raw: o,
  };
}

export interface PerpsLeaderRow {
  rank: number | null;
  account: string;
  pnl: number | null;
  notional: number | null;
  accountValue: number | null;
  roi: number | null;
}

export function parseLeaderRow(r: PerpsRow): PerpsLeaderRow | null {
  const account = r.account ?? r.address;
  if (typeof account !== "string" || account === "") return null;
  return {
    rank: num(r.rank),
    account: account.toLowerCase(),
    pnl: num(r.pnl),
    notional: num(r.notional),
    accountValue: num(r.account_value ?? r.accountValue),
    roi: num(r.roi),
  };
}

// ------------------------------------------------------------------ 读取

export interface PerpsDeps {
  fetcher?: PerpsFetcher;
}

export interface PerpsList<T> {
  rows: T[];
  /** 上游给了多少行（解析前）。 */
  rawRows: number;
  total: number | null;
}

function parseList<T>(
  body: unknown,
  parse: (r: PerpsRow) => T | null,
): PerpsList<T> {
  const raw = rowsOf(body) ?? [];
  const rows: T[] = [];
  for (const r of raw) {
    const p = parse(r);
    if (p) rows.push(p);
  }
  return { rows, rawRows: raw.length, total: totalOf(body) };
}

export async function fetchPerpsTickers(
  deps: PerpsDeps = {},
): Promise<PerpsList<PerpsTicker>> {
  return parseList(
    await getPerpsJson(perpsApiUrl("tickers"), deps.fetcher),
    parseTicker,
  );
}

export async function fetchPerpsPositionsPage(
  instrumentId: number,
  page: { limit?: number; offset?: number } = {},
  deps: PerpsDeps = {},
): Promise<PerpsList<PerpsPosition>> {
  const url = perpsApiUrl("largest-positions", {
    instrument_id: instrumentId,
    limit: page.limit ?? PERPS_POSITIONS_PAGE,
    offset: page.offset ?? null,
  });
  return parseList(await getPerpsJson(url, deps.fetcher), parsePosition);
}

export interface PerpsPositionsRead {
  rows: PerpsPosition[];
  total: number | null;
  pages: number;
  /** 翻到上限还没读到 total 行。 */
  truncated: boolean;
}

/**
 * 一个品种的大户仓位读到底：按 offset 翻页，读够 total 行、或者一页不满、或者到页数上限为止。
 * 同一个账户在同一个品种上只算一次（翻页期间名次变动可能让一行出现两次）。
 */
export async function fetchPerpsPositionsAll(
  instrumentId: number,
  opts: { pageSize?: number; maxPages?: number } & PerpsDeps = {},
): Promise<PerpsPositionsRead> {
  const pageSize = opts.pageSize ?? PERPS_POSITIONS_PAGE;
  const maxPages = opts.maxPages ?? PERPS_POSITIONS_MAX_PAGES;
  const seen = new Set<string>();
  const rows: PerpsPosition[] = [];
  let total: number | null = null;
  let pages = 0;
  for (let offset = 0; pages < maxPages; offset += pageSize) {
    const page = await fetchPerpsPositionsPage(
      instrumentId,
      { limit: pageSize, offset: offset === 0 ? undefined : offset },
      opts,
    );
    pages++;
    total = page.total ?? total;
    for (const r of page.rows) {
      const key = `${r.account}:${r.side ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(r);
    }
    if (page.rawRows < pageSize) break;
    if (total != null && rows.length >= total) break;
  }
  const truncated = total != null ? rows.length < total : false;
  return { rows, total, pages, truncated };
}

export async function fetchPerpsExchangeStats(
  startMs: number,
  endMs: number,
  deps: PerpsDeps = {},
): Promise<PerpsStats> {
  const url = perpsApiUrl("exchange-stats", {
    start_timestamp: startMs,
    end_timestamp: endMs,
  });
  return parseStats(await getPerpsJson(url, deps.fetcher));
}

export async function fetchPerpsLeaderboard(
  window: "day" | "week" | "month" | "all" = "week",
  sortBy: "pnl" | "roi" | "notional" = "pnl",
  deps: PerpsDeps = {},
): Promise<PerpsList<PerpsLeaderRow>> {
  const url = perpsApiUrl("leaderboard", { window, sort_by: sortBy });
  return parseList(await getPerpsJson(url, deps.fetcher), parseLeaderRow);
}
