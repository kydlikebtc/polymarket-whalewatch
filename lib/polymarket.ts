import { z } from "zod";
import type { Trade } from "./types";
import { dedupKey } from "./trades";
import { newCacheBust } from "./dataApiV2";
import { fetchWithRetry, TRANSIENT_STATUS } from "./fetchWithRetry";

// Polymarket retired Data API v1: the docs set 2026-10-24, and from
// 2026-11-02 the old routes answer HTTP 410 Gone — which is what surfaced on
// the scanner as "getTradesWindow 410". Every /trades read now goes to
// /v2/trades (https://docs.polymarket.com/migrate/data-api-v1-to-v2):
//   - params are snake_case (filter_type / filter_amount / taker_only / side /
//     condition); `offset` and `market` are rejected with 400;
//   - pages are walked with the opaque keyset `cursor` from
//     `pagination.next_cursor`; `limit` (max 1000) only sizes the FIRST page —
//     a cursor carries its own page size, so a later `limit` is ignored;
//   - `next_cursor: null` ends a walk. `has_more` is exact, so a short or even
//     empty page does NOT mean the feed is exhausted;
//   - the body is `{ data, pagination }` and rows are snake_case. They are
//     mapped back to the internal camelCase `Trade` (v1's field names) right
//     here, so dedup keys, stored rows and every consumer stay untouched.
// Verified live 2026-11-03: rows come newest-first (block timestamp desc), the
// CASH filter holds (every row's size × price ≥ filter_amount), wallets are
// lowercase, numbers are JSON numbers and `timestamp` is epoch seconds.
const TRADES_V2_URL = "https://data-api.polymarket.com/v2/trades";

// /trades-specific retry wrapper: 12s timeout (server-side filter_amount scans
// can be slow when matches are sparse) and the historical [fetchTrades] log
// label. The backoff/transient-status policy lives in the shared fetchWithRetry.
const fetchTrades = (url: string) =>
  fetchWithRetry(url, { timeoutMs: 12_000, label: "fetchTrades" });

// Every live read of /v2/trades carries a `_cb` nobody has used before. Without
// one, the same URL kept answering from the same frozen copy for up to about
// five minutes: measured through the live site on 2026-12-24, five amount
// floors asked in the same second had their newest fill 7, 68, 206, 28 and 206
// seconds back, and 29 seconds later each of them returned the very same rows.
// The alert loop asks one identical URL every 4 seconds, so its median delay
// from fill to read was 119 s while the upstream itself reported a 3 s lag.
//
// /v2/trades ignores parameters it does not know (200 with an unknown param,
// probed 2026-12-24), but /v2/user-stats on the same host refuses them. If the
// feed ever starts to, a 400 on the first page is asked once more without
// `_cb`: a feed that can be minutes old beats alerts that stop.
async function fetchFirstPage(
  filters: TradesFeedFilters,
  limit: number,
): Promise<{ res: Response; filters: TradesFeedFilters }> {
  const res = await fetchTrades(tradesPageUrl(filters, null, limit));
  if (res.status !== 400 || filters.cacheBust == null) return { res, filters };
  const bare: TradesFeedFilters = { ...filters, cacheBust: undefined };
  const again = await fetchTrades(tradesPageUrl(bare, null, limit));
  if (!again.ok) return { res, filters };
  console.warn(
    "[fetchTrades] /v2/trades refused the cache-buster (400) and accepted the same request without it — this read may be minutes old",
  );
  return { res: again, filters: bare };
}

// Default depth budget per walk, in raw rows. v1 hard-capped `offset` at 3000
// (deeper requests failed with 400 "max historical activity offset of 3000
// exceeded"). v2's keyset cursor has no such cap, so the budget is now a
// request-cost choice, not an upstream wall: the interactive and high-cadence
// sweeps keep the v1-era reach (a cursor walk is sequential, so depth is
// latency), and a caller that can afford more passes `maxDepth`
// (getTradesWindow) — the once-a-day market aggregate does.
export const MAX_TRADES_DEPTH = 3000;

/** Filters of one /v2/trades walk — re-sent identically on every page. */
export interface TradesFeedFilters {
  minUsd: number; // CASH floor: size × price ≥ minUsd
  side?: "BUY" | "SELL";
  condition?: string; // one market's conditionId (v1's `market`)
  cacheBust?: string; // sent as `_cb`: one value per walk (see fetchFirstPage)
}

/**
 * URL of one page of a /v2/trades walk. The first page (`cursor` null) is
 * sized by `limit`; every later page passes the previous page's next_cursor
 * with the SAME filters (the cursor carries only its seek anchor and page
 * size — changing a filter mid-walk silently re-anchors the feed). `offset`
 * is never sent: v2 rejects it with 400 even when it is 0.
 */
export function tradesPageUrl(
  filters: TradesFeedFilters,
  cursor: string | null,
  limit: number,
): string {
  const q = new URLSearchParams();
  if (filters.condition) q.set("condition", filters.condition);
  q.set("filter_type", "CASH");
  q.set("filter_amount", String(filters.minUsd));
  q.set("taker_only", "true");
  if (filters.side) q.set("side", filters.side);
  if (filters.cacheBust) q.set("_cb", filters.cacheBust);
  if (cursor != null) q.set("cursor", cursor);
  else q.set("limit", String(limit));
  return `${TRADES_V2_URL}?${q.toString()}`;
}

// One /v2/trades row, reduced to the fields the app reads and renamed to the
// internal (v1) camelCase Trade. token_id is v1's `asset`.
const TradeRowV2Schema = z
  .object({
    proxy_wallet: z.string(),
    side: z.enum(["BUY", "SELL"]),
    token_id: z.string(),
    condition_id: z.string(),
    size: z.number(),
    price: z.number(),
    timestamp: z.number(),
    title: z.string(),
    slug: z.string(),
    event_slug: z.string(),
    outcome: z.string(),
    outcome_index: z.number(),
    transaction_hash: z.string(),
  })
  .transform(
    (r): Trade => ({
      proxyWallet: r.proxy_wallet,
      side: r.side,
      asset: r.token_id,
      conditionId: r.condition_id,
      size: r.size,
      price: r.price,
      timestamp: r.timestamp,
      title: r.title,
      slug: r.slug,
      eventSlug: r.event_slug,
      outcome: r.outcome,
      outcomeIndex: r.outcome_index,
      transactionHash: r.transaction_hash,
    }),
  );

// v2's feed also carries fills it cannot attribute to one labeled outcome of
// one market. The reference documents the sentinel ("`999` means the outcome
// could not be labeled"); live on 2026-11-03 such rows were COMBO (parlay)
// fills — a `0x03…` combo condition, a title like "A vs B AND C vs D", and
// empty outcome / slug / event_slug — at 1 in 40 fills ≥$10k and 1 in 40 ≥$500
// (none in 40 at ≥$2k). Every consumer of this feed assumes a single binary
// market: settlement reads gamma's outcomePrices[outcomeIndex], the reverse
// controls flip index 0↔1, consensus groups by (condition, outcome), the
// market card and categories resolve the condition and event on gamma. So an
// unlabeled row would fire an alert with no outcome that can never settle; it
// is skipped here, at the one place every /v2/trades read is parsed.
export const UNLABELED_OUTCOME_INDEX = 999;

export function isUnlabeledTrade(
  t: Pick<Trade, "outcomeIndex" | "outcome">,
): boolean {
  return t.outcomeIndex === UNLABELED_OUTCOME_INDEX || t.outcome.trim() === "";
}

// The engine polls the same newest page every few seconds, so the skip is
// reported at most once per interval per source instead of on every poll.
const UNLABELED_LOG_INTERVAL_MS = 10 * 60_000;
const lastUnlabeledLog = new Map<string, number>();

// Per-row salvage parse: one malformed row (API shape drift) must not poison
// the whole page — the old all-or-nothing z.array fallback returned RAW rows,
// letting NaN notionals slip past every filter (NaN comparisons are all false)
// and fire "$NaN" alerts. Bad rows are dropped and summarized in one warn with
// the first issue path so shape drift stays diagnosable from the log.
// Unlabeled rows (see isUnlabeledTrade) are skipped too, logged separately.
// Input is the `data` array of a /v2/trades page (snake_case rows).
export function parseTradeRows(raw: unknown, source: string): Trade[] {
  if (!Array.isArray(raw)) {
    console.warn(`[${source}] response is not an array — treating as empty`);
    return [];
  }
  const rows: Trade[] = [];
  let dropped = 0;
  let unlabeled = 0;
  let firstIssue: string | null = null;
  for (const row of raw) {
    const parsed = TradeRowV2Schema.safeParse(row);
    if (parsed.success) {
      if (isUnlabeledTrade(parsed.data)) {
        unlabeled++;
        continue;
      }
      rows.push(parsed.data);
      continue;
    }
    dropped++;
    if (!firstIssue) {
      const i = parsed.error.issues[0];
      firstIssue = i ? `${i.path.join(".")}: ${i.message}` : "unknown issue";
    }
  }
  if (dropped > 0) {
    console.warn(
      `[${source}] dropped ${dropped}/${raw.length} malformed row(s), kept ${rows.length} (first issue: ${firstIssue})`,
    );
  }
  if (unlabeled > 0) {
    const now = Date.now();
    const last = lastUnlabeledLog.get(source);
    if (last === undefined || now - last >= UNLABELED_LOG_INTERVAL_MS) {
      lastUnlabeledLog.set(source, now);
      console.log(
        `[${source}] skipped ${unlabeled}/${raw.length} unlabeled row(s) (outcome_index ${UNLABELED_OUTCOME_INDEX} or no outcome: combo fills); further skips are logged at most every ${UNLABELED_LOG_INTERVAL_MS / 60_000} min`,
      );
    }
  }
  return rows;
}

export interface TradesPage {
  rows: Trade[]; // salvage-parsed, mapped to the internal Trade
  // RAW rows served (salvage-dropped rows included — they still occupied the
  // page, so depth accounting must not shrink when a row is dropped).
  rawCount: number;
  nextCursor: string | null; // null = this walk has no further page
}

/**
 * Parse one /v2/trades body. A documented miss is `data: null` (or `[]`),
 * never an error. Only `next_cursor` decides continuation — a short or empty
 * page with a cursor is NOT the end; `has_more: false` always is.
 */
export function parseTradesPage(body: unknown, source: string): TradesPage {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    console.warn(
      `[${source}] response is not a {data, pagination} page — treating as empty`,
    );
    return { rows: [], rawCount: 0, nextCursor: null };
  }
  const { data, pagination } = body as {
    data?: unknown;
    pagination?: { next_cursor?: unknown; has_more?: unknown } | null;
  };
  const raw = data ?? [];
  const next = pagination?.next_cursor;
  return {
    rows: parseTradeRows(raw, source),
    rawCount: Array.isArray(raw) ? raw.length : 0,
    nextCursor:
      pagination?.has_more !== false && typeof next === "string" && next !== ""
        ? next
        : null,
  };
}

export interface LargeTradesOpts {
  // Window edge: rows older than this are pre-window backlog the engine has
  // already dispositioned — stop paginating (and drop them) on first sight.
  sinceSec?: number;
  // Page budget. 1 (default) keeps the historical single-page behavior for
  // scripts; the embedded engine passes more so a hot cycle can page deeper
  // instead of silently dropping the overflow.
  maxPages?: number;
  // Batched "any of these already processed?" probe (one seen_trades IN(...)
  // query per page). Once a page touches previously-seen trades, deeper pages
  // are all old news — no point topping up.
  hasSeenAny?: (trades: Trade[]) => boolean;
}

/**
 * Newest-first large-trades feed. The first page is sized by `limit`; when
 * the feed has more (next_cursor) and every row on the page is still new to
 * the caller (unseen + inside the window), the next cursor page is appended
 * (same depth budget and mid-walk degradation policy as getTradesWindow) so a
 * burst cycle no longer silently loses the overflow. Depth accounting uses
 * the RAW row count: salvage-dropped rows still occupied page slots.
 */
export async function getLargeTrades(
  minUsd: number,
  limit = 500,
  opts: LargeTradesOpts = {},
): Promise<Trade[]> {
  const { sinceSec, maxPages = 1, hasSeenAny } = opts;
  let filters: TradesFeedFilters = { minUsd, cacheBust: newCacheBust() };
  const out: Trade[] = [];
  let cursor: string | null = null;
  let walked = 0; // raw rows consumed so far — v1's offset
  for (let page = 0; page < maxPages; page++) {
    if (walked > MAX_TRADES_DEPTH) {
      console.warn(
        `[getLargeTrades] depth budget ${MAX_TRADES_DEPTH} reached (${out.length} rows) — stopping top-up`,
      );
      return out;
    }
    let res: Response;
    if (cursor == null) ({ res, filters } = await fetchFirstPage(filters, limit));
    else res = await fetchTrades(tradesPageUrl(filters, cursor, limit));
    if (!res.ok) {
      // Mid-top-up failure degrades to the fetched prefix (same policy as
      // getTradesWindow's mid-walk handling); a first-page failure is still a
      // real error for the caller to handle.
      if (page > 0) {
        console.warn(
          `[getLargeTrades] top-up page ${page} failed (${res.status}) — keeping ${out.length} fetched rows`,
        );
        return out;
      }
      throw new Error(`getLargeTrades ${res.status}`);
    }
    const { rows, rawCount, nextCursor } = parseTradesPage(
      await res.json(),
      "getLargeTrades",
    );
    for (const t of rows) {
      // Newest-first: the first row older than sinceSec marks the window edge;
      // everything deeper is pre-window backlog.
      if (sinceSec != null && t.timestamp < sinceSec) return out;
      out.push(t);
    }
    if (nextCursor == null || nextCursor === cursor) return out; // end of the feed
    // More rows exist. Only rows NEW to the engine justify going deeper — the
    // rolling feed always has more, so "has more" alone is not a burst signal.
    if (hasSeenAny && rows.length > 0 && hasSeenAny(rows)) return out;
    if (page === maxPages - 1) {
      console.warn(
        `[getLargeTrades] page budget spent (page ${page + 1}/${maxPages}, ${rawCount} rows) with more rows behind it — some large trades this cycle may be missed`,
      );
      return out;
    }
    console.warn(
      `[getLargeTrades] page of unseen in-window rows with more behind it — topping up with the next cursor page`,
    );
    walked += rawCount;
    cursor = nextCursor;
  }
  return out;
}

// ---------------------------------------------------------------- 按钱包读成交

// 合单的点名补读（拆单聚合 S15）：按钱包和时间窗把一个市场上的成交再读一遍。v2 只在带 user 时认
// start / end（裸的成交流不认，2026-12-03 探测）；taker_only 是 false 时多出这个钱包自己的挂单成交，
// 行里没有吃单、挂单的标记，所以要分开两边得各读一次（lib/orders/reread.ts）。不带 CASH 下限：补读
// 要的就是抓取下限以下的小单。行照样是新的在前，翻页用游标。

/** 按钱包读成交的一次请求。 */
export interface WalletTradesQuery {
  /** 钱包（发给上游时转小写）。 */
  wallet: string;
  /** 只要这个市场的（conditionId）。 */
  condition?: string;
  side?: "BUY" | "SELL";
  /** 时间窗（unix 秒，两端都含）：start 往下取整，end 往上取整。 */
  start: number;
  end: number;
  /** true：只要吃单成交（上游的默认）；false：连这个钱包自己的挂单成交一起。 */
  takerOnly: boolean;
  /** 当 `_cb` 发：同一次读的几页用同一个值，免得拿到中间哪层缓存里的旧副本。 */
  cacheBust?: string;
}

/** 按钱包读成交每页多少行（上游第一页最多 1,000）。 */
export const WALLET_TRADES_PAGE_LIMIT = 500;
/** 最多翻几页；翻完了还有下一页就算截断。 */
export const WALLET_TRADES_MAX_PAGES = 2;

/** 按钱包读成交的一页。第一页带 limit，之后的页带上一页的游标、同样的条件。 */
export function walletTradesUrl(
  q: WalletTradesQuery,
  cursor: string | null,
  limit: number,
): string {
  const p = new URLSearchParams();
  p.set("user", q.wallet.toLowerCase());
  if (q.condition) p.set("condition", q.condition);
  if (q.side) p.set("side", q.side);
  p.set("start", String(Math.floor(q.start)));
  p.set("end", String(Math.ceil(q.end)));
  p.set("taker_only", q.takerOnly ? "true" : "false");
  if (q.cacheBust) p.set("_cb", q.cacheBust);
  if (cursor != null) p.set("cursor", cursor);
  else p.set("limit", String(limit));
  return `${TRADES_V2_URL}?${p.toString()}`;
}

export interface WalletTradesResult {
  rows: Trade[];
  /** 页数用完了还有下一页：rows 不是这个时间窗里的全部。 */
  truncated: boolean;
}

export interface WalletTradesOpts {
  limit?: number;
  maxPages?: number;
  /** 每次请求的时限（毫秒），默认 8 秒。 */
  timeoutMs?: number;
  /** 每次请求最多试几次（瞬时错误才重试），默认 2。 */
  attempts?: number;
}

/**
 * 按钱包、时间窗读一个市场上的成交。请求失败（重试完还是错，或者不是 200）就抛错，由调用方当作
 * 这次没读到；翻页时后面的页失败同样抛错（前面读到的不算数：缺了中间的页，分不清吃单和挂单）。
 */
export async function getWalletTrades(
  q: WalletTradesQuery,
  opts: WalletTradesOpts = {},
): Promise<WalletTradesResult> {
  const limit = opts.limit ?? WALLET_TRADES_PAGE_LIMIT;
  const maxPages = opts.maxPages ?? WALLET_TRADES_MAX_PAGES;
  const query: WalletTradesQuery = { cacheBust: newCacheBust(), ...q };
  const rows: Trade[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchWithRetry(walletTradesUrl(query, cursor, limit), {
      timeoutMs: opts.timeoutMs ?? 8_000,
      attempts: opts.attempts ?? 2,
      label: "fetchWalletTrades",
    });
    if (!res.ok) throw new Error(`getWalletTrades ${res.status}`);
    const parsed = parseTradesPage(await res.json(), "getWalletTrades");
    rows.push(...parsed.rows);
    if (parsed.nextCursor == null || parsed.nextCursor === cursor) {
      return { rows, truncated: false };
    }
    cursor = parsed.nextCursor;
  }
  return { rows, truncated: true };
}

// ---------------------------------------------------------------- 按市场读成交（连挂单）

// 合单的对手盘（拆单聚合 S28）：一个市场的成交流带 taker_only=false 时多出挂单方的行（每行一个钱包、
// 一个代币、那个钱包自己的方向，行里没有吃单、挂单的标记）。裸的市场成交流不认 start / end（2026-12-03
// 探测），只能从最新的往回翻，所以给一个「翻到这一秒以前就停」的界限和页数上限。不带 CASH 下限。

/** 按市场读成交每页多少行。 */
export const MARKET_TRADES_PAGE_LIMIT = 500;
/** 按市场读成交最多翻几页。 */
export const MARKET_TRADES_MAX_PAGES = 4;

export interface MarketTradesQuery {
  /** 市场（conditionId）。 */
  condition: string;
  /** false：连挂单方的行一起；true：只要吃单的行。 */
  takerOnly: boolean;
  /** 当 `_cb` 发，见 WalletTradesQuery。 */
  cacheBust?: string;
}

/** 按市场读成交的一页。第一页带 limit，之后的页带上一页的游标、同样的条件。 */
export function marketTradesUrl(
  q: MarketTradesQuery,
  cursor: string | null,
  limit: number,
): string {
  const p = new URLSearchParams();
  p.set("condition", q.condition);
  p.set("taker_only", q.takerOnly ? "true" : "false");
  if (q.cacheBust) p.set("_cb", q.cacheBust);
  if (cursor != null) p.set("cursor", cursor);
  else p.set("limit", String(limit));
  return `${TRADES_V2_URL}?${p.toString()}`;
}

export interface MarketTradesResult {
  rows: Trade[];
  /** 读了几页。 */
  pages: number;
  /** 读到的最旧一行的时间（一行都没有是 null）。 */
  oldestTs: number | null;
  /** 页数用完了、还没翻到 untilTs 以前，后面还有：rows 不全。 */
  truncated: boolean;
}

export interface MarketTradesOpts {
  limit?: number;
  maxPages?: number;
  /** 翻到比这一秒更早的行就停（这一秒本身的行留着，同一秒可能跨页）。 */
  untilTs?: number;
  timeoutMs?: number;
  attempts?: number;
}

/**
 * 从最新的往回读一个市场的成交。请求失败（重试完还是错，或者不是 200）就抛错，由调用方当作这次
 * 没读到；后面的页失败同样抛错（缺了中间的页，同一笔交易的行可能不全）。
 */
export async function getMarketTrades(
  q: MarketTradesQuery,
  opts: MarketTradesOpts = {},
): Promise<MarketTradesResult> {
  const limit = opts.limit ?? MARKET_TRADES_PAGE_LIMIT;
  const maxPages = opts.maxPages ?? MARKET_TRADES_MAX_PAGES;
  const query: MarketTradesQuery = { cacheBust: newCacheBust(), ...q };
  const rows: Trade[] = [];
  let cursor: string | null = null;
  let oldestTs: number | null = null;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchWithRetry(marketTradesUrl(query, cursor, limit), {
      timeoutMs: opts.timeoutMs ?? 8_000,
      attempts: opts.attempts ?? 2,
      label: "fetchMarketTrades",
    });
    if (!res.ok) throw new Error(`getMarketTrades ${res.status}`);
    const parsed = parseTradesPage(await res.json(), "getMarketTrades");
    rows.push(...parsed.rows);
    for (const t of parsed.rows) {
      if (oldestTs == null || t.timestamp < oldestTs) oldestTs = t.timestamp;
    }
    const done =
      parsed.nextCursor == null ||
      parsed.nextCursor === cursor ||
      (opts.untilTs != null && oldestTs != null && oldestTs < opts.untilTs);
    if (done) return { rows, pages: page + 1, oldestTs, truncated: false };
    cursor = parsed.nextCursor;
  }
  return { rows, pages: maxPages, oldestTs, truncated: true };
}

export interface TradesWindowQuery {
  minUsd: number;
  side?: "BUY" | "SELL";
  sinceSec: number;
  maxPages?: number;
  // Raw rows one walk may consume before it stops truncated (default
  // MAX_TRADES_DEPTH). maxPages, the hard guard, defaults to a size that
  // lets the walk spend it.
  maxDepth?: number;
}

// Window-sweep page size. 250 (down from 500 in the v1 era): the v1 origin
// filled a page by scanning history until `limit` rows matched, so on a sparse
// side (e.g. SELL @ $10k) a 250-row page needed ~half the scan and was far
// less likely to hit the ~5.75s origin timeout behind cold-cache 408s. Kept on
// v2 so the request budget of a sweep is unchanged.
const WINDOW_PAGE_LIMIT = 250;

// When the FIRST page STILL comes back transient after fetchWithRetry's whole
// backoff budget, re-ask it smaller before giving up: a cheaper query usually
// completes even on a cold cache. 250 → 125 → 60 (max 2 shrinks). Later pages
// can't be shrunk — their cursor fixes the page size.
const SHRINK_LIMITS = [125, 60];

// Page guard sized from the row budget. At full 250-row pages a walk spends
// its budget in ceil(maxDepth/250) + 1 pages (the check runs before each
// page); seven more absorb short pages. 20 for the default 3000 rows, as before.
function defaultWindowPages(maxDepth: number): number {
  return Math.ceil(maxDepth / WINDOW_PAGE_LIMIT) + 8;
}

/**
 * Fetch all large trades newer than `sinceSec`. The global feed has no time
 * filter (v2 honours start/end only on per-user queries), so we walk it with
 * the keyset cursor; rows come back newest-first, so we stop as soon as we see
 * a row older than the cutoff (window edge reached → complete).
 *
 * `maxPages` bounds the number of CONSUMED pages (first-page shrink retries
 * don't burn budget); by default it is sized from `maxDepth` (20 pages for the
 * default MAX_TRADES_DEPTH: the budget is 13 full 250-row pages, plus slack
 * for short ones).
 *
 * `truncated:true` means we hit `maxPages`, the depth budget, or a mid-window
 * failure (a rejected cursor, or a 408/5xx surviving every retry — cold
 * upstream cache) before reaching the edge, so older in-window trades may
 * still exist and are NOT included — the fetched prefix is still a complete,
 * self-consistent (shorter) window.
 */
export async function getTradesWindow({
  minUsd,
  side,
  sinceSec,
  maxDepth = MAX_TRADES_DEPTH,
  maxPages = defaultWindowPages(maxDepth),
}: TradesWindowQuery): Promise<{ trades: Trade[]; truncated: boolean }> {
  const out: Trade[] = [];
  let filters: TradesFeedFilters = { minUsd, side, cacheBust: newCacheBust() };
  let cursor: string | null = null;
  let walked = 0; // raw rows consumed so far — v1's offset
  for (let pages = 0; pages < maxPages; pages++) {
    if (walked > maxDepth) {
      console.warn(
        `[getTradesWindow] depth budget ${maxDepth} reached (${out.length} rows) — window truncated`,
      );
      return { trades: out, truncated: true };
    }
    let limit = WINDOW_PAGE_LIMIT;
    let res: Response;
    if (cursor == null) ({ res, filters } = await fetchFirstPage(filters, limit));
    else res = await fetchTrades(tradesPageUrl(filters, cursor, limit));
    // Shrink-retry: a transient status that survived fetchWithRetry's backoff
    // means the origin timed out filling this page (cold cache on an expensive
    // query) — re-ask the first page smaller before giving up.
    if (cursor == null) {
      for (const shrunk of SHRINK_LIMITS) {
        if (res.ok || !TRANSIENT_STATUS.has(res.status)) break;
        console.warn(
          `[getTradesWindow] transient ${res.status} on the first page at limit=${limit} — retrying with limit=${shrunk}`,
        );
        limit = shrunk;
        res = await fetchTrades(tradesPageUrl(filters, null, limit));
      }
    }
    if (!res.ok) {
      // A mid-walk 400 means the server refused our cursor (expired, or
      // re-anchored): degrade to the fetched prefix instead of failing the
      // whole scan. A 400 on the FIRST page is a genuinely bad request and
      // still throws.
      if (res.status === 400 && cursor != null) {
        console.warn(
          `[getTradesWindow] cursor rejected after ${walked} rows (${out.length} kept) — window truncated`,
        );
        return { trades: out, truncated: true };
      }
      // A transient status that survived every retry: the already-fetched
      // prefix is still a complete, self-consistent shorter window — return it
      // truncated instead of discarding paid-for pages. A FIRST-page transient
      // still throws: there is no prefix to salvage.
      if (TRANSIENT_STATUS.has(res.status) && cursor != null) {
        console.warn(
          `[getTradesWindow] transient ${res.status} persisted after ${walked} rows despite retries (${out.length} fetched) — window truncated`,
        );
        return { trades: out, truncated: true };
      }
      throw new Error(`getTradesWindow ${res.status}`);
    }
    const { rows, rawCount, nextCursor } = parseTradesPage(
      await res.json(),
      "getTradesWindow",
    );
    for (const t of rows) {
      // Newest-first ordering: the first older-than-cutoff row marks the window edge.
      if (t.timestamp < sinceSec) return { trades: out, truncated: false };
      out.push(t);
    }
    // No next cursor = the feed itself ended inside the window: complete.
    if (nextCursor == null) return { trades: out, truncated: false };
    // A cursor that doesn't advance would re-serve this page forever.
    if (nextCursor === cursor) {
      console.warn(
        `[getTradesWindow] cursor did not advance after ${walked + rawCount} rows — window truncated`,
      );
      return { trades: out, truncated: true };
    }
    walked += rawCount;
    cursor = nextCursor;
  }
  // Hit the page cap before reaching the window edge — more in-window rows may exist.
  console.warn(
    `[getTradesWindow] hit maxPages=${maxPages} (${out.length} rows) — window may be incomplete`,
  );
  return { trades: out, truncated: true };
}

export interface DeepWindowResult {
  trades: Trade[];
  truncated: boolean;
  // Start of the COMPLETE merged window. Equals the requested sinceSec when
  // the full window was covered; later (more recent) when depth ran out.
  effectiveSinceSec: number;
  // One side's sweep failed outright and the rows are the survivor's only:
  // every row has the same `side`. A consumer that needs both sides of each
  // market (buy and sell totals) must skip such a window — `truncated` alone
  // cannot tell it from a window that merely ran out of depth.
  sideFailed: boolean;
}

/**
 * Deeper window fetch: BUY and SELL are swept SEPARATELY so each side gets its
 * own depth budget (`maxDepth`, default MAX_TRADES_DEPTH — v1's per-query
 * offset cap, kept as the default per-walk budget on v2), roughly doubling how
 * far back a dense window can reach — the sparser SELL side often covers the
 * full window even when BUY caps out.
 *
 * The merged result is trimmed to the newest truncation edge so accounting
 * stays complete for BOTH sides of every wallet (a wallet's sells are never
 * silently missing from a window that includes its buys). Overlapping
 * pagination re-serves are deduped.
 *
 * Degradation: the two sides are ISOLATED (allSettled). If one side fails
 * outright (e.g. a first-page 408 that survived every retry — typical of the
 * upstream's cold cache on expensive sparse-side queries), the survivor is
 * returned as a truncated window whose effectiveSinceSec is the survivor's
 * own oldest row ("now" = zero coverage when the survivor is empty), instead
 * of failing the whole scan. Only when BOTH sides fail does an error
 * propagate — with the original "getTradesWindow <status>" message shape
 * that /api/scan's error presentation relies on.
 */
export async function getTradesWindowDeep({
  minUsd,
  sinceSec,
  maxDepth = MAX_TRADES_DEPTH,
  maxPages = defaultWindowPages(maxDepth),
}: Omit<TradesWindowQuery, "side">): Promise<DeepWindowResult> {
  const [buyRes, sellRes] = await Promise.allSettled([
    getTradesWindow({ minUsd, side: "BUY", sinceSec, maxPages, maxDepth }),
    getTradesWindow({ minUsd, side: "SELL", sinceSec, maxPages, maxDepth }),
  ]);

  if (buyRes.status === "rejected" && sellRes.status === "rejected") {
    // Nothing to salvage — surface the BUY error AS-IS so callers keep seeing
    // the "getTradesWindow <status>" shape; log both reasons for diagnosis.
    console.warn(
      `[getTradesWindowDeep] BOTH sides failed (BUY: ${String(buyRes.reason)}; SELL: ${String(sellRes.reason)})`,
    );
    throw buyRes.reason;
  }

  const fulfilled: Array<{ trades: Trade[]; truncated: boolean }> = [];
  let sideFailed = false;
  for (const [label, settled] of [
    ["BUY", buyRes],
    ["SELL", sellRes],
  ] as const) {
    if (settled.status === "fulfilled") {
      fulfilled.push(settled.value);
      continue;
    }
    sideFailed = true;
    console.warn(
      `[getTradesWindowDeep] ${label} side failed (${String(settled.reason)}) — degrading to the surviving side, window truncated`,
    );
  }

  // The complete merged window starts at the NEWEST truncation edge: beyond
  // it one side is blind, so its rows are dropped to keep netting honest.
  let effectiveSinceSec = sinceSec;
  for (const r of fulfilled) {
    if (r.truncated && r.trades.length > 0) {
      const oldest = r.trades[r.trades.length - 1].timestamp;
      if (oldest > effectiveSinceSec) effectiveSinceSec = oldest;
    }
  }
  if (sideFailed) {
    // The failed side is blind for the WHOLE window, so honest coverage only
    // reaches back to the survivor's own oldest row. An EMPTY survivor means
    // zero verified coverage — report "now" and return the empty window
    // rather than throwing (callers render the coverage note, not an error).
    const survivor = fulfilled[0];
    const oldest =
      survivor.trades.length > 0
        ? survivor.trades[survivor.trades.length - 1].timestamp
        : Math.floor(Date.now() / 1000);
    if (oldest > effectiveSinceSec) effectiveSinceSec = oldest;
  }

  const seen = new Set<string>();
  const trades: Trade[] = [];
  for (const t of fulfilled.flatMap((r) => r.trades)) {
    if (t.timestamp < effectiveSinceSec) continue;
    const k = dedupKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    trades.push(t);
  }
  trades.sort((a, b) => b.timestamp - a.timestamp);
  return {
    trades,
    truncated: sideFailed || effectiveSinceSec > sinceSec,
    effectiveSinceSec,
    sideFailed,
  };
}
