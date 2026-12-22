import { z } from "zod";
import { fetchWithRetry } from "./fetchWithRetry";
import {
  dataApiV2PageUrl,
  dataApiV2Url,
  positionRowToV1,
  readV2Page,
} from "./dataApiV2";
import { readPositionMetadata } from "./positionMeta";

// The book is read from /v2/positions (v1 /positions is retired: HTTP 410
// since 2026-11-02). v1 served it as 8 offset pages of 50; v2 serves up to
// 1000 rows a page, so the same 400-row budget is one request.
const HOLDINGS_ROW_BUDGET = 400;
const MAX_PAGES = 8; // guard against clamped pages / empty pages with a cursor

// Status OPEN (the v2 default) is the superset: live rows plus resolved-but-
// unredeemed ones, which parseHoldings drops by `redeemable` — the same row set
// v1 /positions served. The 1-share floor is v1's `sizeThreshold` default;
// v2's own TOKENS floor defaults to 0.1.
const OPEN_BOOK = { status: "OPEN", filter_type: "TOKENS", filter_amount: 1 };

// Drop sub-dollar leftovers so the list shows real positions, not dust.
const DUST_USD = 1;

// The display slice of a /positions row. Same endpoint fetchResolvedOpenPositions
// uses, but here we keep the LIVE (unresolved) rows — the wallet's active book.
const HoldingRowSchema = z.object({
  title: z.string(),
  conditionId: z.string().optional().default(""), // powers the 🎯 market-card jump
  slug: z.string().optional().default(""), // per-MARKET slug (gamma /markets?slug=)
  eventSlug: z.string().optional().default(""),
  outcome: z.string(),
  size: z.number(), // shares held
  avgPrice: z.number(), // entry (cost) price
  curPrice: z.number(), // current mark
  currentValue: z.number(), // USD, mark-to-market
  cashPnl: z.number(), // USD unrealized
  percentPnl: z.number(), // % unrealized
  redeemable: z.boolean(), // true = market resolved (decided), awaiting redeem
  endDate: z.string().nullable().optional(),
  outcomeIndex: z.number().int().nullable().optional(),
});

export interface Holding {
  title: string;
  conditionId: string; // "" when the upstream row lacked it
  slug: string;
  eventSlug: string;
  outcome: string;
  size: number;
  avgPrice: number;
  curPrice: number;
  currentValue: number;
  cashPnl: number;
  percentPnl: number;
  endDate: string | null;
  /** 上游给的结果序号(0 / 1;多结果市场的一档也是 0 / 1);没给是 null。 */
  outcomeIndex?: number | null;
  /**
   * 方向型市场(Protocol V2,Z1)的那一格:持仓行 metadata.module = "directional" 时上游给的
   * instrument(kind = threshold / bucket / void,index,bucket_count);别的市场没有这个键。
   */
  directional?: {
    kind: string | null;
    index: number | null;
    bucketCount: number | null;
  };
}

export interface HoldingsSummary {
  holdings: Holding[]; // LIVE positions, sorted by currentValue desc
  totalValue: number;
  totalCashPnl: number;
  count: number;
  truncated: boolean;
}

/**
 * Pure: raw /positions rows → LIVE (unresolved) holdings, sorted by current
 * value desc, dust dropped, with portfolio totals. `redeemable: true` rows are
 * resolved (decided, awaiting redeem) and excluded — this is the wallet's
 * ACTIVE book (what it is currently betting on), not its settled history.
 */
export function parseHoldings(
  rawRows: unknown[],
  truncated = false,
): HoldingsSummary {
  const holdings: Holding[] = [];
  for (const row of rawRows) {
    const parsed = HoldingRowSchema.safeParse(row);
    if (!parsed.success) continue;
    const r = parsed.data;
    if (r.redeemable) continue; // resolved → not a live holding
    if (r.currentValue < DUST_USD) continue; // dust
    const meta = readPositionMetadata(row);
    holdings.push({
      title: r.title,
      conditionId: r.conditionId ?? "",
      slug: r.slug ?? "",
      eventSlug: r.eventSlug ?? "",
      outcome: r.outcome,
      size: r.size,
      avgPrice: r.avgPrice,
      curPrice: r.curPrice,
      currentValue: r.currentValue,
      cashPnl: r.cashPnl,
      percentPnl: r.percentPnl,
      endDate: r.endDate ?? null,
      outcomeIndex: r.outcomeIndex ?? null,
      ...(meta?.module === "directional"
        ? {
            directional: meta.instrument ?? {
              kind: null,
              index: null,
              bucketCount: null,
            },
          }
        : {}),
    });
  }
  holdings.sort((a, b) => b.currentValue - a.currentValue);
  return {
    holdings,
    totalValue: holdings.reduce((s, h) => s + h.currentValue, 0),
    totalCashPnl: holdings.reduce((s, h) => s + h.cashPnl, 0),
    count: holdings.length,
    truncated,
  };
}

// One wallet's CURRENT position in a specific market outcome — the "stock"
// (what it holds now) that complements the consensus/disagreement "flow" (what
// it net-bought in the window). Used as extra reference on the expanded rows.
export interface MarketPosition {
  outcome: string;
  size: number; // shares held now
  avgPrice: number;
  curPrice: number;
  currentValue: number; // USD, mark-to-market
  cashPnl: number; // USD unrealized
  percentPnl: number; // % unrealized
}

const MarketPosRowSchema = z.object({
  outcome: z.string(),
  size: z.number(),
  avgPrice: z.number(),
  curPrice: z.number(),
  currentValue: z.number(),
  cashPnl: z.number(),
  percentPnl: z.number(),
});

/**
 * Pure: raw /positions rows (already market-filtered) → a map of
 * outcome(lowercased) → MarketPosition. A wallet holding both sides of a market
 * (hedger) yields two entries; a wallet that fully sold out yields none. Dust
 * (current value < $1 and < 1 share) is dropped so "cleared" reads as cleared.
 */
export function parseMarketPositions(
  rawRows: unknown[],
): Record<string, MarketPosition> {
  const out: Record<string, MarketPosition> = {};
  for (const row of rawRows) {
    const parsed = MarketPosRowSchema.safeParse(row);
    if (!parsed.success) continue;
    const r = parsed.data;
    if (r.currentValue < DUST_USD && r.size < 1) continue;
    out[r.outcome.toLowerCase()] = {
      outcome: r.outcome,
      size: r.size,
      avgPrice: r.avgPrice,
      curPrice: r.curPrice,
      currentValue: r.currentValue,
      cashPnl: r.cashPnl,
      percentPnl: r.percentPnl,
    };
  }
  return out;
}

// Fetch one wallet's CURRENT positions in a single market via the server-side
// condition filter (v2 `condition`, v1's `market`) — one cheap call, no
// pagination (a wallet holds at most a couple of outcomes per market).
export async function fetchWalletMarketPositions(
  wallet: string,
  conditionId: string,
): Promise<Record<string, MarketPosition>> {
  const url = dataApiV2Url("/positions", {
    user: wallet,
    condition: conditionId,
    ...OPEN_BOOK,
  });
  // Retry transient 5xx/429 — a big market fans out many of these at once, so a
  // momentary rate-limit must not silently degrade a wallet's holding to "—".
  const res = await fetchWithRetry(url, {
    timeoutMs: 8000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "fetchWalletMarketPositions",
  });
  if (!res.ok) throw new Error(`fetchWalletMarketPositions ${res.status}`);
  const { rows } = readV2Page(await res.json());
  return parseMarketPositions(rows.map(positionRowToV1));
}

// Fetch a wallet's current holdings from /v2/positions, largest current value
// first. Sorting by value (v1 sorted by share count) only matters past the
// budget: a truncated book then keeps the wallet's biggest positions, which is
// what the dossier sorts by and totals. Same row set as
// fetchResolvedOpenPositions, but parseHoldings keeps the LIVE rows.
export async function fetchCurrentHoldings(
  wallet: string,
  opts: { maxRows?: number } = {},
): Promise<HoldingsSummary> {
  const { maxRows = HOLDINGS_ROW_BUDGET } = opts;
  const raw: unknown[] = [];
  let truncated = false;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = dataApiV2PageUrl(
      "/positions",
      {
        user: wallet,
        ...OPEN_BOOK,
        sort_by: "CURRENT_VALUE",
        sort_direction: "DESC",
      },
      Math.min(maxRows, 1000),
      cursor,
    );
    // Shared retry: v2 meters /v2/positions at 200 req/10s and answers a burst
    // with 429 + Retry-After, which a dossier open must ride out, not surface.
    const res = await fetchWithRetry(url, {
      timeoutMs: 8000,
      headers: { "User-Agent": "polymarket-whalewatch" },
      label: "fetchCurrentHoldings",
    });
    if (!res.ok) throw new Error(`fetchCurrentHoldings ${res.status}`);
    const { rows, nextCursor } = readV2Page(await res.json());
    raw.push(...rows.map(positionRowToV1));
    if (nextCursor === null) break; // the whole book is in
    // More exists but the budget is spent (or the cursor is stuck, or the
    // page guard is hit): flag it so the dossier says the list is partial.
    if (
      raw.length >= maxRows ||
      nextCursor === cursor ||
      page === MAX_PAGES - 1
    ) {
      truncated = true;
      break;
    }
    cursor = nextCursor;
  }
  return parseHoldings(raw, truncated);
}
