import { z } from "zod";
import type { Trade } from "./types";
import { dedupKey } from "./trades";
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

// Depth budget per walk, in raw rows. v1 hard-capped `offset` at 3000 (deeper
// requests failed with 400 "max historical activity offset of 3000 exceeded").
// v2's keyset cursor has no such cap, but every sweep keeps the v1-era reach
// so this migration changes the transport only — not how far back a window
// reaches, nor how many requests a sweep may spend. Raising it is a separate
// decision.
export const MAX_TRADES_DEPTH = 3000;

/** Filters of one /v2/trades walk — re-sent identically on every page. */
export interface TradesFeedFilters {
  minUsd: number; // CASH floor: size × price ≥ minUsd
  side?: "BUY" | "SELL";
  condition?: string; // one market's conditionId (v1's `market`)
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

// Per-row salvage parse: one malformed row (API shape drift) must not poison
// the whole page — the old all-or-nothing z.array fallback returned RAW rows,
// letting NaN notionals slip past every filter (NaN comparisons are all false)
// and fire "$NaN" alerts. Bad rows are dropped and summarized in one warn with
// the first issue path so shape drift stays diagnosable from the log.
// Input is the `data` array of a /v2/trades page (snake_case rows).
export function parseTradeRows(raw: unknown, source: string): Trade[] {
  if (!Array.isArray(raw)) {
    console.warn(`[${source}] response is not an array — treating as empty`);
    return [];
  }
  const rows: Trade[] = [];
  let dropped = 0;
  let firstIssue: string | null = null;
  for (const row of raw) {
    const parsed = TradeRowV2Schema.safeParse(row);
    if (parsed.success) {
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
  const filters: TradesFeedFilters = { minUsd };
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
    const res = await fetchTrades(tradesPageUrl(filters, cursor, limit));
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

export interface TradesWindowQuery {
  minUsd: number;
  side?: "BUY" | "SELL";
  sinceSec: number;
  maxPages?: number;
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

/**
 * Fetch all large trades newer than `sinceSec`. The global feed has no time
 * filter (v2 honours start/end only on per-user queries), so we walk it with
 * the keyset cursor; rows come back newest-first, so we stop as soon as we see
 * a row older than the cutoff (window edge reached → complete).
 *
 * `maxPages` bounds the number of CONSUMED pages (first-page shrink retries
 * don't burn budget); the default 20 comfortably reaches the depth budget
 * (MAX_TRADES_DEPTH) at 250 rows/page (13 pages) with slack for short pages.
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
  maxPages = 20,
}: TradesWindowQuery): Promise<{ trades: Trade[]; truncated: boolean }> {
  const out: Trade[] = [];
  const filters: TradesFeedFilters = { minUsd, side };
  let cursor: string | null = null;
  let walked = 0; // raw rows consumed so far — v1's offset
  for (let pages = 0; pages < maxPages; pages++) {
    if (walked > MAX_TRADES_DEPTH) {
      console.warn(
        `[getTradesWindow] depth budget ${MAX_TRADES_DEPTH} reached (${out.length} rows) — window truncated`,
      );
      return { trades: out, truncated: true };
    }
    let limit = WINDOW_PAGE_LIMIT;
    let res = await fetchTrades(tradesPageUrl(filters, cursor, limit));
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
}

/**
 * Deeper window fetch: BUY and SELL are swept SEPARATELY so each side gets its
 * own depth budget (MAX_TRADES_DEPTH — v1's per-query offset cap, kept as the
 * per-walk budget on v2), roughly doubling how far back a dense window can
 * reach — the sparser SELL side often covers the full window even when BUY
 * caps out.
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
  maxPages = 20,
}: Omit<TradesWindowQuery, "side">): Promise<DeepWindowResult> {
  const [buyRes, sellRes] = await Promise.allSettled([
    getTradesWindow({ minUsd, side: "BUY", sinceSec, maxPages }),
    getTradesWindow({ minUsd, side: "SELL", sinceSec, maxPages }),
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
  };
}
