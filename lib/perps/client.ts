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
  "statistics",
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

/**
 * 品种信息（`info/instruments`，Y6 / T27）。T27 按 docs.polymarket.com 的接口文档写；12-18 用网页读取工具读了一次
 * 真接口：外层是数组，89 行，字段和文档一致（数字多是字符串，risk_tiers 的 lower_bound 也是字符串）；品类多一种
 * pre_ipo；没有一行带 settlement，下架的品种直接从单子里消失（见 store.ts 的 PERPS_DELIST_*）。另有文档没写的
 * ui_live_time（毫秒）、post_only、fee_override、funding_multiplier，本站不读。字段读法宽松，读不到是 null。
 *
 * Z2：上游 12-15 起先上架、后开盘的品种带 opens_at（毫秒），开盘前下单报 instrument_not_open。12-18 实读：只有
 * H200-USD（id 111）带它，值是当天 17:00 UTC；这个品种已经在 tickers 里（标记价是指数价，最新价、未平仓、人数都是 0），
 * 大户仓位答 total 0、空表，不报错。
 */
export interface PerpsInstrumentInfo {
  instrumentId: number;
  symbol: string;
  /** 上游的品类：equity / commodity / index / crypto（开放集）。 */
  category: string | null;
  displaySymbol: string | null;
  baseAsset: string | null;
  maxLeverage: number | null;
  /** 分档最高杠杆：名义价值不低于 lowerBound 的仓位最多 maxLeverage 倍。 */
  riskTiers: { lowerBound: number; maxLeverage: number }[];
  /** 资金费率结算间隔（秒），由 "1h" 这样的写法换算；读不到是 null。 */
  fundingIntervalSec: number | null;
  isolatedOnly: boolean | null;
  closeOnly: boolean | null;
  /** 有结算记录 = 已下架。 */
  settled: boolean;
  /** 开盘时刻（秒）：上游给了 opens_at 才有，开盘以后上游可能还留着，读的人自己和现在比。没给是 null（或没有这个键）。 */
  opensAt?: number | null;
}

/** "1h" / "8h" / "30m" / 3600 → 秒。 */
export function intervalSec(v: unknown): number | null {
  const n = num(v);
  if (n != null) return n > 0 ? n : null;
  if (typeof v !== "string") return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([smhd])\s*$/i.exec(v);
  if (!m) return null;
  const k = { s: 1, m: 60, h: 3600, d: 86_400 }[
    m[2].toLowerCase() as "s" | "m" | "h" | "d"
  ];
  const sec = Number(m[1]) * k;
  return sec > 0 ? sec : null;
}

const boolOf = (v: unknown): boolean | null =>
  typeof v === "boolean"
    ? v
    : v === 1 || v === "true"
      ? true
      : v === 0 || v === "false"
        ? false
        : null;
const strOf = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

export function parseInstrumentInfo(r: PerpsRow): PerpsInstrumentInfo | null {
  const id = num(r.instrument_id ?? r.instrumentId ?? r.id);
  const symbol = strOf(r.symbol ?? r.name);
  if (id == null || !Number.isInteger(id) || symbol == null) return null;
  const tiersRaw = r.risk_tiers ?? r.riskTiers;
  const riskTiers: { lowerBound: number; maxLeverage: number }[] = [];
  if (Array.isArray(tiersRaw)) {
    for (const t of tiersRaw) {
      if (!t || typeof t !== "object") continue;
      const o = t as PerpsRow;
      const lb = num(o.lower_bound ?? o.lowerBound);
      const ml = num(o.max_leverage ?? o.maxLeverage);
      if (lb != null && ml != null && ml > 0) {
        riskTiers.push({ lowerBound: lb, maxLeverage: ml });
      }
    }
    riskTiers.sort((a, b) => a.lowerBound - b.lowerBound);
  }
  const ml = num(r.max_leverage ?? r.maxLeverage);
  const settlement = r.settlement;
  return {
    instrumentId: id,
    symbol,
    category: strOf(r.category)?.toLowerCase() ?? null,
    displaySymbol: strOf(r.display_symbol ?? r.displaySymbol),
    baseAsset: strOf(r.base_asset ?? r.baseAsset),
    maxLeverage: ml != null && ml > 0 ? ml : null,
    riskTiers,
    fundingIntervalSec: intervalSec(r.funding_interval ?? r.fundingInterval),
    isolatedOnly: boolOf(r.isolated_only ?? r.isolatedOnly),
    closeOnly: boolOf(r.close_only ?? r.closeOnly),
    settled: settlement != null && typeof settlement === "object",
    opensAt: epochSec(r.opens_at ?? r.opensAt),
  };
}

/**
 * 单品种 24 小时统计（`info/statistics`）。12-18 网页读取实读：外层是数组，每行 instrument_id、symbol、volume（字符串）、
 * open_price（字符串）、klines（数组的数组，不读）；个别行多一个 share_unit_version。
 */
export interface PerpsInstrumentStat {
  instrumentId: number;
  /** 24 小时成交额（报价币，即美元）。 */
  volume24h: number | null;
  /** 24 小时窗口最早一根 K 线的开盘价；上游没有 K 线时给 "0"，这里当 null。 */
  open24h: number | null;
}

export function parseInstrumentStat(r: PerpsRow): PerpsInstrumentStat | null {
  const id = num(r.instrument_id ?? r.instrumentId ?? r.id);
  if (id == null || !Number.isInteger(id)) return null;
  const open = num(r.open_price ?? r.openPrice);
  return {
    instrumentId: id,
    volume24h: num(r.volume ?? r.volume_24h ?? r.volume24h),
    open24h: open != null && open > 0 ? open : null,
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

/**
 * 单笔盈利榜（`leaderboard/wins?window=`，Z2）。12-18 用网页读取工具实读：外层 {window, timestamp, entries}，没有 total；
 * 每行 rank、account（大小写混写）、instrument_id、symbol、side（long / short）、pnl（字符串）、timestamp（毫秒）、
 * leverage（整数；上游 11-19 起才有，是平仓成交那一刻的杠杆，可以是 null）。limit 只收 1–100（101 回 400），不认 offset
 * （offset=100 照样从第 1 名给），所以最多就是前 100 笔。同一个账户可以占好几行。日、周、月、全部四个窗口都能读。
 */
export interface PerpsWinRow {
  rank: number | null;
  account: string;
  instrumentId: number | null;
  symbol: string | null;
  side: PerpsSide | null;
  pnl: number | null;
  /** 这一笔平仓的时刻（秒）。 */
  at: number | null;
  leverage: number | null;
}

export function parseWinRow(r: PerpsRow): PerpsWinRow | null {
  const account = r.account ?? r.address;
  if (typeof account !== "string" || account === "") return null;
  const id = num(r.instrument_id ?? r.instrumentId);
  const lev = num(r.leverage);
  return {
    rank: num(r.rank),
    account: account.toLowerCase(),
    instrumentId: id != null && Number.isInteger(id) ? id : null,
    symbol: strOf(r.symbol),
    side: sideOf(r.side, null),
    pnl: num(r.pnl),
    at: epochSec(r.timestamp ?? r.time),
    leverage: lev != null && lev > 0 ? lev : null,
  };
}

/**
 * 资金费率结算记录（`funding?instrument_id=`，Z2）。12-18 用网页读取工具实读：{data: [{funding_rate（字符串）, timestamp
 * （毫秒，整点后几十毫秒）}], more}，新的在前，一次最多 100 条；不带时间只给最近 24 小时。按时间窗翻页：start_timestamp
 * 不动，end_timestamp 设成这一页最老一条的前 1 毫秒（上游 9-14 起带 cursor 回 400）。每条是一个结算时刻，费率属于刚结束
 * 的那一期。
 */
export interface PerpsFundingPoint {
  /** 结算时刻（毫秒）。 */
  atMs: number;
  /** 每期费率（小数）。 */
  rate: number;
}

export function parseFundingPoint(r: PerpsRow): PerpsFundingPoint | null {
  const t = num(r.timestamp ?? r.time);
  const rate = num(r.funding_rate ?? r.fundingRate ?? r.rate);
  if (t == null || t <= 0 || rate == null) return null;
  return { atMs: t > 1e12 ? Math.floor(t) : Math.floor(t * 1000), rate };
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

export async function fetchPerpsInstruments(
  deps: PerpsDeps = {},
): Promise<PerpsList<PerpsInstrumentInfo>> {
  return parseList(
    await getPerpsJson(perpsApiUrl("instruments"), deps.fetcher),
    parseInstrumentInfo,
  );
}

export async function fetchPerpsStatistics(
  deps: PerpsDeps = {},
): Promise<PerpsList<PerpsInstrumentStat>> {
  return parseList(
    await getPerpsJson(perpsApiUrl("statistics"), deps.fetcher),
    parseInstrumentStat,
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

export type PerpsBoardWindow = "day" | "week" | "month" | "all";
/**
 * 排行榜的排序。pnl 在运行机上实测过（T6）；roi、notional、account_value 和翻页参数 offset 12-18 用网页读取工具各读了
 * 一次：都按这一列从大到小排，offset=25 从第 26 名开始，account_value 是下划线写法（金丝雀探针 perps-loop 仍各试一次）。
 */
export type PerpsBoardSort = "pnl" | "roi" | "notional" | "account_value";
/** 排行榜一页几行（T6 实测：每页 25）。 */
export const PERPS_BOARD_PAGE = 25;

export async function fetchPerpsLeaderboard(
  window: PerpsBoardWindow = "week",
  sortBy: PerpsBoardSort = "pnl",
  deps: PerpsDeps = {},
  page: { offset?: number } = {},
): Promise<PerpsList<PerpsLeaderRow>> {
  const url = perpsApiUrl("leaderboard", {
    window,
    sort_by: sortBy,
    offset: page.offset ? page.offset : null,
  });
  return parseList(await getPerpsJson(url, deps.fetcher), parseLeaderRow);
}

/** 单笔盈利榜一次读几行：上游只收 1–100，也不翻页（Z2）。 */
export const PERPS_WINS_LIMIT = 100;

export async function fetchPerpsWins(
  window: PerpsBoardWindow = "week",
  deps: PerpsDeps = {},
  limit: number = PERPS_WINS_LIMIT,
): Promise<PerpsList<PerpsWinRow>> {
  const url = perpsApiUrl("leaderboard/wins", { window, limit });
  return parseList(await getPerpsJson(url, deps.fetcher), parseWinRow);
}

/** 资金费率记录一次最多翻几页（100 条一页，30 天是 720 条、8 页）。 */
export const PERPS_FUNDING_MAX_PAGES = 10;

export interface PerpsFundingHistoryRead {
  /** 读到的结算记录，新的在前，同一时刻只留一条。 */
  rows: PerpsFundingPoint[];
  pages: number;
  /** 翻到页数上限，上游还说有更多。 */
  truncated: boolean;
}

/**
 * 一个品种从 sinceMs 到现在的资金费率记录：第一页只带 start_timestamp（上游给最新的 100 条），之后每页把
 * end_timestamp 设成上一页最老一条的前 1 毫秒。上游说没有更多（more 不是 true）、一页是空的、最老一条已经早于
 * sinceMs、或者到页数上限就停。
 */
export async function fetchPerpsFundingHistory(
  instrumentId: number,
  sinceMs: number,
  opts: { maxPages?: number } & PerpsDeps = {},
): Promise<PerpsFundingHistoryRead> {
  const maxPages = opts.maxPages ?? PERPS_FUNDING_MAX_PAGES;
  const seen = new Set<number>();
  const rows: PerpsFundingPoint[] = [];
  let endMs: number | null = null;
  let pages = 0;
  let truncated = false;
  for (;;) {
    const url = perpsApiUrl("funding", {
      instrument_id: instrumentId,
      start_timestamp: Math.floor(sinceMs),
      end_timestamp: endMs,
    });
    const body = await getPerpsJson(url, opts.fetcher);
    pages++;
    const page = parseList(body, parseFundingPoint).rows;
    const more =
      !!body &&
      typeof body === "object" &&
      (body as Record<string, unknown>).more === true;
    if (page.length === 0) break;
    let oldest = Infinity;
    for (const p of page) {
      oldest = Math.min(oldest, p.atMs);
      if (p.atMs < sinceMs || seen.has(p.atMs)) continue;
      seen.add(p.atMs);
      rows.push(p);
    }
    if (!more || oldest <= sinceMs) break;
    // 上游没往前走（同一页又给了一遍）就停，免得原地打转。
    if (endMs != null && oldest > endMs) break;
    endMs = oldest - 1;
    if (pages >= maxPages) {
      truncated = true;
      break;
    }
  }
  rows.sort((a, b) => b.atMs - a.atMs);
  return { rows, pages, truncated };
}

export interface PerpsBoardRead {
  rows: PerpsLeaderRow[];
  total: number | null;
  pages: number;
  /** 想要的行数没读够（上游给的 total 更多，但翻页停了）。 */
  short: boolean;
}

/**
 * 排行榜读前 want 行：按 offset 翻页（每页 25），一页不满、读够、到 total、或者一页里没有新账户（上游不认 offset、
 * 每次都给第一页）就停。同一个账户只算一次。
 */
export async function fetchPerpsLeaderboardTop(
  window: PerpsBoardWindow,
  sortBy: PerpsBoardSort,
  want: number,
  deps: PerpsDeps = {},
): Promise<PerpsBoardRead> {
  const seen = new Set<string>();
  const rows: PerpsLeaderRow[] = [];
  let total: number | null = null;
  let pages = 0;
  const maxPages = Math.ceil(want / PERPS_BOARD_PAGE) + 2;
  for (let offset = 0; rows.length < want && pages < maxPages; ) {
    const page = await fetchPerpsLeaderboard(window, sortBy, deps, { offset });
    pages++;
    total = page.total ?? total;
    let fresh = 0;
    for (const r of page.rows) {
      if (seen.has(r.account)) continue;
      seen.add(r.account);
      rows.push(r);
      fresh++;
    }
    if (fresh === 0 || page.rawRows < PERPS_BOARD_PAGE) break;
    if (total != null && rows.length >= total) break;
    offset += page.rawRows;
  }
  const got = rows.slice(0, want);
  const short = got.length < want && (total == null || got.length < total);
  return { rows: got, total, pages, short };
}

// ---------------------------------------------------------------- 账户持仓（T30 / T32）
//
// info/portfolio?address=（权重 5）。12-18 用网页读取工具读了两个真地址，比文档多两样：每个仓位有 leverage（整数），
// 外层有 coverage：
// { positions: [{ instrument_id, symbol, size（带符号字符串：多正空负）, entry_price, leverage, unrealized_pnl,
//   return_on_equity }], equity（字符串）, coverage: { metadata_available, missing_instrument_ids: [], collateral },
//   timestamp（毫秒） }。没有清算价和保证金。
// coverage 说的是这次回答缺了哪些品种的持仓（读到的两个地址都是空数组）：缺的品种不能当「没有仓位」看。

export interface PerpsPortfolioPosition {
  instrumentId: number | null;
  symbol: string | null;
  /** 带符号：多头正、空头负。 */
  size: number | null;
  entryPrice: number | null;
  unrealizedPnl: number | null;
  returnOnEquity: number | null;
  /** 上游给的仓位杠杆（12-18 实读才知道有）；没给是 null。 */
  leverage: number | null;
}

/** 这次回答缺了什么。上游没给 coverage 时是 null（当作没缺）。 */
export interface PerpsPortfolioCoverage {
  /** false = 上游说这次没拿到品种元数据，仓位可能不全。 */
  metadataAvailable: boolean | null;
  /** 这些品种的持仓这次没读到。 */
  missingInstrumentIds: number[];
}

export interface PerpsPortfolio {
  equity: number | null;
  /** 上游时间戳（秒）。 */
  atSec: number | null;
  positions: PerpsPortfolioPosition[];
  coverage?: PerpsPortfolioCoverage | null;
}

/** 这次回答能不能拿来说「这个品种没有仓位」：品种在 missing 里、或者上游说没拿到元数据，就不能。 */
export function portfolioCovers(
  p: PerpsPortfolio,
  instrumentId: number | null,
): boolean {
  const c = p.coverage;
  if (!c) return true;
  if (c.metadataAvailable === false) return false;
  return instrumentId == null || !c.missingInstrumentIds.includes(instrumentId);
}

function parseCoverage(v: unknown): PerpsPortfolioCoverage | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as PerpsRow;
  const raw = o.missing_instrument_ids ?? o.missingInstrumentIds;
  const missing: number[] = [];
  if (Array.isArray(raw)) {
    for (const x of raw) {
      const n = num(x);
      if (n != null && Number.isInteger(n)) missing.push(n);
    }
  }
  return {
    metadataAvailable: boolOf(o.metadata_available ?? o.metadataAvailable),
    missingInstrumentIds: missing,
  };
}

export function parsePortfolio(body: unknown): PerpsPortfolio {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    throw new Error("perps portfolio: not an object");
  const outer = body as PerpsRow;
  // 外面再包一层 data 的也认。
  const b =
    outer.positions === undefined &&
    outer.data &&
    typeof outer.data === "object" &&
    !Array.isArray(outer.data)
      ? (outer.data as PerpsRow)
      : outer;
  const raw = Array.isArray(b.positions) ? b.positions : [];
  const positions: PerpsPortfolioPosition[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const p = r as PerpsRow;
    const id = num(p.instrument_id ?? p.instrumentId);
    positions.push({
      instrumentId: id == null ? null : Math.trunc(id),
      symbol: typeof p.symbol === "string" ? p.symbol : null,
      size: num(p.size),
      entryPrice: num(p.entry_price ?? p.entryPrice),
      unrealizedPnl: num(p.unrealized_pnl ?? p.unrealizedPnl),
      returnOnEquity: num(p.return_on_equity ?? p.returnOnEquity),
      leverage: (() => {
        const l = num(p.leverage);
        return l != null && l > 0 ? l : null;
      })(),
    });
  }
  return {
    equity: num(b.equity),
    atSec: epochSec(b.timestamp),
    positions,
    coverage: parseCoverage(b.coverage),
  };
}

export async function fetchPerpsPortfolio(
  address: string,
  deps: PerpsDeps = {},
): Promise<PerpsPortfolio> {
  const url = perpsApiUrl("portfolio", { address });
  return parsePortfolio(await getPerpsJson(url, deps.fetcher));
}
