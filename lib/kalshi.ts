import { fetchWithRetry } from "./fetchWithRetry";

// Kalshi 公开行情接口的读取(Coinglass 方向第五期 G18 的前置:门 C,2026-11-12)。
//
// 脑暴文档第五期写的是「先用金丝雀从真实客户端探一次 Kalshi 再定」:云端开发容器
// 连不上 Kalshi(代理拒绝),11-06 用网页抓取也没读到,所以这里的取数函数先由上游
// 金丝雀在 GitHub 的 runner 上跑(lib/upstreamCanaryProbes.ts 的 kalshi-* 探针)。
//
// 只读公开行情(官方 OpenAPI 里这几条都是 `security: []`),不带 key,不碰下单和
// 账户接口。官方文档(docs.kalshi.com,2026-11-12 读):
//   - 主机推荐 external-api.kalshi.com,api.elections.kalshi.com「也支持」;
//   - /events 不含多元组合(MVE)事件,一页最多 200 个,`tickers` 收逗号隔开的事件票号,
//     `with_nested_markets=true` 把市场嵌在事件里;
//   - /markets 的 `event_ticker` 只收一个;
//   - 市场行的价格只剩 `*_dollars` 字符串(0–1),张数只剩 `*_fp` 定点字符串;`title`、
//     `subtitle` 已弃用,`yes_sub_title` 是必有的;
//   - 读限额:基础档每秒 20 次;429 不带 Retry-After。
//
// 字段两套写法都认(先读 `<名>_dollars` / `<名>_fp`,没有再读旧的整数分 / 整数张),
// 认不出的值一律是 null,不是 0。

export const KALSHI_API = "https://external-api.kalshi.com/trade-api/v2";
/** 官方写「也支持」的旧主机:金丝雀顺带看一眼它还答不答。 */
export const KALSHI_API_ALT = "https://api.elections.kalshi.com/trade-api/v2";
/** 上游计量标签(运营页的计量表按它分)。 */
export const KALSHI_LABEL = "kalshi";
/** /events 一页最多 200 个。 */
export const KALSHI_EVENTS_PAGE = 200;
/** 按一个事件读市场,一页 200 个足够(多结果事件一般几十档)。 */
export const KALSHI_MARKETS_PAGE = 200;
/** 按一个事件读市场最多翻几页。 */
const MARKET_PAGES_MAX = 5;

export type KalshiRow = Record<string, unknown>;
export type KalshiFetcher = (url: string) => Promise<Response>;

export interface KalshiEvent {
  eventTicker: string;
  seriesTicker: string | null;
  title: string;
  subTitle: string | null;
  category: string | null;
  mutuallyExclusive: boolean | null;
  /** strike_date(秒);没有是 null。 */
  strikeTs: number | null;
  /** 多元组合(MVE)事件:票号以 KXMVE 开头,是用户拼出来的组合,配对时不看。 */
  multivariate: boolean;
}

export type KalshiPriceUnits = "dollars" | "cents";

export interface KalshiMarket {
  ticker: string;
  eventTicker: string;
  title: string | null;
  /** 「是」那一边的短名:多结果事件里就是这一档的名字。 */
  yesSubTitle: string | null;
  status: string | null;
  /** close_time(秒)。 */
  closeTs: number | null;
  /** 0–1;那一边没有挂单是 null。 */
  yesBid: number | null;
  yesAsk: number | null;
  lastPrice: number | null;
  /** 张数(一张到期付 $1)。 */
  volume24h: number | null;
  openInterest: number | null;
  /** 价格字段读的是哪种写法;一个价格字段都没有是 null。 */
  priceUnits: KalshiPriceUnits | null;
}

// ---------------------------------------------------------------- 字段

const isRow = (v: unknown): v is KalshiRow =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isoSec(v: unknown): number | null {
  const s = str(v);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * 一个价格字段:先读 `<name>_dollars`,没有再读 `<name>`(整数分)。读到了但不在
 * 0–1(0–100 分)之间是 null,units 照样说读的是哪一种。
 */
export function kalshiPrice(
  row: KalshiRow,
  name: string,
): { value: number | null; units: KalshiPriceUnits | null } {
  const d = num(row[`${name}_dollars`]);
  if (d != null)
    return { value: d >= 0 && d <= 1 ? d : null, units: "dollars" };
  const c = num(row[name]);
  if (c != null) {
    return { value: c >= 0 && c <= 100 ? c / 100 : null, units: "cents" };
  }
  return { value: null, units: null };
}

/** 张数:先读 `<name>_fp`,没有再读 `<name>`;负数是 null。 */
export function kalshiCount(row: KalshiRow, name: string): number | null {
  const v = num(row[`${name}_fp`]) ?? num(row[name]);
  return v != null && v >= 0 ? v : null;
}

/** 一边的报价:0 或 1(没有挂单时上游给的边界值)当成没有。 */
const quote = (v: number | null): number | null =>
  v != null && v > 0 && v < 1 ? v : null;

export function parseKalshiEvent(row: unknown): KalshiEvent | null {
  if (!isRow(row)) return null;
  const eventTicker = str(row.event_ticker);
  const title = str(row.title);
  if (!eventTicker || !title) return null;
  const me = row.mutually_exclusive;
  return {
    eventTicker,
    seriesTicker: str(row.series_ticker),
    title,
    subTitle: str(row.sub_title),
    category: str(row.category),
    mutuallyExclusive: typeof me === "boolean" ? me : null,
    strikeTs: isoSec(row.strike_date),
    multivariate: eventTicker.toUpperCase().startsWith("KXMVE"),
  };
}

export function parseKalshiMarket(row: unknown): KalshiMarket | null {
  if (!isRow(row)) return null;
  const ticker = str(row.ticker);
  const eventTicker = str(row.event_ticker);
  if (!ticker || !eventTicker) return null;
  const bid = kalshiPrice(row, "yes_bid");
  const ask = kalshiPrice(row, "yes_ask");
  const last = kalshiPrice(row, "last_price");
  return {
    ticker,
    eventTicker,
    title: str(row.title),
    yesSubTitle: str(row.yes_sub_title) ?? str(row.subtitle),
    status: str(row.status),
    closeTs: isoSec(row.close_time),
    yesBid: quote(bid.value),
    yesAsk: quote(ask.value),
    lastPrice: last.value,
    volume24h: kalshiCount(row, "volume_24h"),
    openInterest: kalshiCount(row, "open_interest"),
    priceUnits: bid.units ?? ask.units ?? last.units,
  };
}

/** 一个市场的中间价:两边都有挂单取中点,不然退到最新成交价。 */
export function kalshiMid(
  m: Pick<KalshiMarket, "yesBid" | "yesAsk" | "lastPrice">,
): number | null {
  if (m.yesBid != null && m.yesAsk != null && m.yesAsk >= m.yesBid) {
    return (m.yesBid + m.yesAsk) / 2;
  }
  return m.lastPrice;
}

/**
 * 列表响应 → 行与下一页游标。`{events: [...], cursor}` / `{markets: [...], cursor}`;
 * 认不出的形状回 null(调用方当成失败,不读成「一行都没有」)。空串游标 = 到头了。
 */
export function readKalshiPage(
  kind: "events" | "markets",
  body: unknown,
): { rows: unknown[]; cursor: string | null } | null {
  if (!isRow(body)) return null;
  const list = body[kind];
  if (!Array.isArray(list)) return null;
  const cursor = str(body.cursor);
  return { rows: list, cursor };
}

// ---------------------------------------------------------------- 请求

type Params = Record<string, string | number | boolean | null | undefined>;

export function kalshiUrl(
  path: string,
  params: Params = {},
  base: string = KALSHI_API,
): string {
  const q = Object.entries(params)
    .filter(([, v]) => v != null && v !== "")
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
    )
    .join("&");
  return `${base}${path}${q ? `?${q}` : ""}`;
}

const defaultFetcher: KalshiFetcher = (url) =>
  fetchWithRetry(url, {
    label: KALSHI_LABEL,
    timeoutMs: 15_000,
    headers: { accept: "application/json" },
  });

async function getJson(
  url: string,
  fetcher: KalshiFetcher,
): Promise<{ body: unknown; bytes: number }> {
  const res = await fetcher(url);
  const route = new URL(url).pathname.replace(/^\/trade-api\/v2/, "");
  if (!res.ok) throw new Error(`kalshi ${route} ${res.status}`);
  const text = await res.text();
  try {
    return { body: JSON.parse(text) as unknown, bytes: text.length };
  } catch {
    throw new Error(`kalshi ${route}: 不是 JSON`);
  }
}

export interface KalshiDeps {
  fetcher?: KalshiFetcher;
  nowMs?: () => number;
}

export interface KalshiStatus {
  exchangeActive: boolean | null;
  tradingActive: boolean | null;
}

export async function fetchKalshiStatus(
  deps: KalshiDeps & { base?: string } = {},
): Promise<KalshiStatus> {
  const { body } = await getJson(
    kalshiUrl("/exchange/status", {}, deps.base),
    deps.fetcher ?? defaultFetcher,
  );
  if (!isRow(body)) throw new Error("kalshi /exchange/status: 形状认不出");
  const b = (v: unknown) => (typeof v === "boolean" ? v : null);
  return {
    exchangeActive: b(body.exchange_active),
    tradingActive: b(body.trading_active),
  };
}

export interface KalshiEventsRead {
  /** 读到的事件(给了 onPage 时不攒在这里,是空的)。 */
  events: KalshiEvent[];
  pages: number;
  /** 上游给了多少行(解析之前)。 */
  raw: number;
  /** 缺 event_ticker 或 title、丢掉的行。 */
  unreadable: number;
  /** 翻到了头(最后一页没有游标)。 */
  complete: boolean;
  /** 停在哪:到头、页数上限、时间预算、出错。 */
  stop: "end" | "pages" | "budget" | "error";
  /** 读到的响应正文一共多少字节。 */
  bytes: number;
  error: string | null;
  /**
   * 没翻到头时,下一次从哪个游标接着翻(出错时是出错那一页的游标,接着翻就是重试那一页;
   * 从第一页起就出错是 null)。翻到头了是 null。
   */
  next: string | null;
}

/**
 * 按游标翻 /events,最多 maxPages 页或 budgetMs。从不抛:出错、到了上限都带着已经
 * 读到的那几页回来(complete = false,stop 说停在哪,出错时 error 说原因,next 说从哪
 * 接着翻)。
 *
 * 引擎那条循环一轮只翻一段:cursor 从上一轮停下的地方接着翻,pause 在两页之间等一下
 * (不等的话上游答 429,门 C 实测连翻 100 页重试了 63 次),onPage 每读到一页就交出去
 * (两万多个事件不攒在一个数组里,分词也跟着一页一页做)。
 */
export async function fetchKalshiEvents(
  opts: KalshiDeps & {
    status?: string;
    maxPages: number;
    budgetMs?: number;
    pageSize?: number;
    cursor?: string | null;
    pause?: () => Promise<void>;
    onPage?: (events: KalshiEvent[]) => void;
  },
): Promise<KalshiEventsRead> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const nowMs = opts.nowMs ?? Date.now;
  const started = nowMs();
  const out: KalshiEventsRead = {
    events: [],
    pages: 0,
    raw: 0,
    unreadable: 0,
    complete: false,
    stop: "error",
    bytes: 0,
    error: null,
    next: null,
  };
  const seen = new Set<string>();
  let cursor: string | null = opts.cursor ?? null;
  try {
    for (let page = 0; page < opts.maxPages; page++) {
      if (opts.budgetMs != null && nowMs() - started > opts.budgetMs) {
        out.stop = "budget";
        out.next = cursor;
        return out;
      }
      if (page > 0 && opts.pause) await opts.pause();
      out.next = cursor;
      const { body, bytes } = await getJson(
        kalshiUrl("/events", {
          status: opts.status ?? "open",
          limit: opts.pageSize ?? KALSHI_EVENTS_PAGE,
          cursor,
        }),
        fetcher,
      );
      const read = readKalshiPage("events", body);
      if (!read) throw new Error("kalshi /events: 形状认不出");
      out.pages++;
      out.bytes += bytes;
      out.raw += read.rows.length;
      const got: KalshiEvent[] = [];
      for (const row of read.rows) {
        const e = parseKalshiEvent(row);
        if (!e) out.unreadable++;
        else if (!seen.has(e.eventTicker)) {
          seen.add(e.eventTicker);
          got.push(e);
        }
      }
      if (opts.onPage) opts.onPage(got);
      else out.events.push(...got);
      if (!read.cursor || read.rows.length === 0) {
        out.complete = true;
        out.stop = "end";
        out.next = null;
        return out;
      }
      cursor = read.cursor;
    }
    out.stop = "pages";
    out.next = cursor;
  } catch (e) {
    out.stop = "error";
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

/** 一个事件下的全部市场(按游标翻,最多 5 页)。非 2xx、形状认不出就抛。 */
export async function fetchKalshiMarkets(
  eventTicker: string,
  deps: KalshiDeps = {},
): Promise<{
  markets: KalshiMarket[];
  raw: number;
  unreadable: number;
  bytes: number;
}> {
  const fetcher = deps.fetcher ?? defaultFetcher;
  const markets: KalshiMarket[] = [];
  let raw = 0;
  let unreadable = 0;
  let bytes = 0;
  let cursor: string | null = null;
  for (let page = 0; page < MARKET_PAGES_MAX; page++) {
    const got = await getJson(
      kalshiUrl("/markets", {
        event_ticker: eventTicker,
        limit: KALSHI_MARKETS_PAGE,
        cursor,
      }),
      fetcher,
    );
    bytes += got.bytes;
    const read = readKalshiPage("markets", got.body);
    if (!read) throw new Error("kalshi /markets: 形状认不出");
    raw += read.rows.length;
    for (const row of read.rows) {
      const m = parseKalshiMarket(row);
      if (m) markets.push(m);
      else unreadable++;
    }
    if (!read.cursor || read.rows.length === 0) break;
    cursor = read.cursor;
  }
  return { markets, raw, unreadable, bytes };
}

export interface KalshiNestedEvent {
  event: KalshiEvent;
  /** 嵌在事件里的市场;上游没给 markets 数组是 null。 */
  markets: KalshiMarket[] | null;
}

/**
 * 按票号一批读事件,带嵌套的市场(`/events?tickers=a,b&with_nested_markets=true`)。
 * 只收所问的那几个:上游哪天不认 `tickers`、回一页无关的事件,也不会当成所问的。
 * 非 2xx、形状认不出就抛。
 */
export async function fetchKalshiEventsByTicker(
  tickers: readonly string[],
  deps: KalshiDeps = {},
): Promise<{
  events: KalshiNestedEvent[];
  raw: number;
  foreign: number;
  bytes: number;
}> {
  if (tickers.length === 0) return { events: [], raw: 0, foreign: 0, bytes: 0 };
  const want = new Set(tickers);
  const { body, bytes } = await getJson(
    kalshiUrl("/events", {
      tickers: tickers.join(","),
      with_nested_markets: true,
      limit: KALSHI_EVENTS_PAGE,
    }),
    deps.fetcher ?? defaultFetcher,
  );
  const read = readKalshiPage("events", body);
  if (!read) throw new Error("kalshi /events?tickers: 形状认不出");
  const events: KalshiNestedEvent[] = [];
  let foreign = 0;
  for (const row of read.rows) {
    const event = parseKalshiEvent(row);
    if (!event || !want.has(event.eventTicker)) {
      foreign++;
      continue;
    }
    const nested =
      isRow(row) && Array.isArray(row.markets) ? row.markets : null;
    events.push({
      event,
      markets: nested
        ? nested
            .map(parseKalshiMarket)
            .filter((m): m is KalshiMarket => m != null)
        : null,
    });
  }
  return { events, raw: read.rows.length, foreign, bytes };
}
