import { z } from "zod";
import {
  activityRowToV1,
  dataApiV2PageUrl,
  readV2Page,
  type V2Page,
} from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// The dossier analyses a wallet's most recent 2000 trades. v1 /activity capped
// a page at 500 (since 2026-07) and was read as four offset pages fired at
// once. v1 is retired (HTTP 410 since 2026-11-02); /v2/activity serves up to
// 1000 rows per page but is walked by cursor, so pages are sequential by
// construction: the same 2000-row budget is two requests, and a wallet with
// fewer than 1000 trades needs one.
const ROW_BUDGET = 2000;
const PAGE_LIMIT = 1000; // /v2/activity max
// Guard: if the server ever clamps pages below 1000, or serves empty pages
// with a cursor, the walk still reaches the budget or stops.
const MAX_PAGES = 4;

// One TRADE row from /activity, in v1 field names (activityRowToV1 maps the
// v2 row back). usdcSize is USD cash. On v2 it is the cash that actually
// moved: on fee-bearing markets ~2% above size×price on BUYs (fee paid) and
// slightly below on SELLs (verified live 2026-11-03).
const ActivityTradeSchema = z.object({
  timestamp: z.number(),
  conditionId: z.string(),
  side: z.enum(["BUY", "SELL"]),
  size: z.number(),
  usdcSize: z.number(),
  price: z.number(),
  title: z.string().default(""),
  outcome: z.string().default(""),
  eventSlug: z.string().default(""),
  transactionHash: z.string().default(""),
});
export type ActivityTrade = z.infer<typeof ActivityTradeSchema>;

// One /v2/activity page. The _cb param busts the CDN's per-URL cache (on v1 it
// could pin a mis-sorted origin response, so a poisoned cached copy must be
// avoided), which means every call hits the origin: v1 measured ~3s per
// 500-row page, occasionally slower — hence the generous timeout. `start=1`
// asks for full history: v2 floors an omitted `start` to three years back.
// Every page re-sends the same filters (the cursor carries only its anchor
// and page size).
//
// Two attempts through the shared retry, the same envelope as the immediate
// second try this used to make, except that a 429 now waits for its
// Retry-After first: /v2/activity allows 200 req/10s and the scanner's
// age-badge fan-out reads the same route.
async function fetchActivityPage(
  wallet: string,
  cursor: string | null,
): Promise<V2Page> {
  const cb =
    Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  const url = dataApiV2PageUrl(
    "/activity",
    {
      user: wallet,
      type: "TRADE",
      sort_by: "TIMESTAMP",
      sort_direction: "DESC",
      start: 1,
      _cb: cb,
    },
    PAGE_LIMIT,
    cursor,
  );
  const res = await fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "fetchRecentTrades",
  });
  if (!res.ok) throw new Error(`fetchRecentTrades ${res.status}`);
  return readV2Page(await res.json());
}

export async function fetchRecentTrades(
  wallet: string,
): Promise<ActivityTrade[]> {
  // Newest first, until the budget is met or the walk ends. Only
  // next_cursor:null ends a walk; a short or empty page with a cursor does
  // not. A page that still fails after its retry fails the whole pull, as
  // before — a silently partial window would be cached for the profile TTL.
  const rows: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES && rows.length < ROW_BUDGET; page++) {
    const { rows: pageRows, nextCursor } = await fetchActivityPage(
      wallet,
      cursor,
    );
    rows.push(...pageRows);
    if (nextCursor === null || nextCursor === cursor) break;
    cursor = nextCursor;
  }
  const out: ActivityTrade[] = [];
  for (const row of rows.slice(0, ROW_BUDGET)) {
    // v2 activity also lists COMBO (parlay) trades, flagged `is_combo: true`;
    // their condition is the combo's own, the title strings the legs together
    // ("A AND B") and the price is the basket's. Every analysis below is per
    // single market (odds bands, market focus, category, split buys), so they
    // stay out — they still occupy the row budget, as they did the page.
    if ((row as { is_combo?: unknown } | null)?.is_combo === true) continue;
    const parsed = ActivityTradeSchema.safeParse(activityRowToV1(row));
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

export interface PriceBand {
  from: number; // inclusive
  to: number; // exclusive (last band includes 1)
  buyUsd: number;
  buyCount: number;
}

export interface MarketFocus {
  conditionId: string;
  title: string;
  eventSlug: string;
  buyUsd: number;
  sellUsd: number;
  netUsd: number;
  trades: number;
  lastTs: number;
}

export interface WalletProfile {
  tradeCount: number;
  buyUsd: number;
  sellUsd: number;
  avgTradeUsd: number;
  // Share of BUY trades under $1k — high values signal a splitter/accumulator.
  smallBuyShare: number | null;
  priceBands: PriceBand[]; // 10 bands over BUY trades
  topMarkets: MarketFocus[]; // by gross traded USD
  firstTs: number | null; // oldest trade in the analyzed window
  lastTs: number | null;
}

const BAND_COUNT = 10;
const SMALL_BUY_USD = 1000;
const TOP_MARKETS = 8;

// Pure analysis over the recent-trade window: where does this wallet play,
// at what odds, and does it build positions in small clips?
export function analyzeTrades(trades: ActivityTrade[]): WalletProfile {
  const priceBands: PriceBand[] = Array.from(
    { length: BAND_COUNT },
    (_, i) => ({
      from: i / BAND_COUNT,
      to: (i + 1) / BAND_COUNT,
      buyUsd: 0,
      buyCount: 0,
    }),
  );
  const markets = new Map<string, MarketFocus>();
  let buyUsd = 0;
  let sellUsd = 0;
  let buyCount = 0;
  let smallBuys = 0;
  let firstTs: number | null = null;
  let lastTs: number | null = null;

  for (const t of trades) {
    if (firstTs === null || t.timestamp < firstTs) firstTs = t.timestamp;
    if (lastTs === null || t.timestamp > lastTs) lastTs = t.timestamp;
    if (t.side === "BUY") {
      buyUsd += t.usdcSize;
      buyCount++;
      if (t.usdcSize < SMALL_BUY_USD) smallBuys++;
      const idx = Math.min(
        BAND_COUNT - 1,
        Math.max(0, Math.floor(t.price * BAND_COUNT)),
      );
      priceBands[idx].buyUsd += t.usdcSize;
      priceBands[idx].buyCount++;
    } else {
      sellUsd += t.usdcSize;
    }
    let m = markets.get(t.conditionId);
    if (!m) {
      m = {
        conditionId: t.conditionId,
        title: t.title,
        eventSlug: t.eventSlug,
        buyUsd: 0,
        sellUsd: 0,
        netUsd: 0,
        trades: 0,
        lastTs: t.timestamp,
      };
      markets.set(t.conditionId, m);
    }
    if (t.side === "BUY") m.buyUsd += t.usdcSize;
    else m.sellUsd += t.usdcSize;
    m.trades++;
    if (t.timestamp > m.lastTs) m.lastTs = t.timestamp;
  }

  const topMarkets = [...markets.values()]
    .map((m) => ({ ...m, netUsd: m.buyUsd - m.sellUsd }))
    .sort((a, b) => b.buyUsd + b.sellUsd - (a.buyUsd + a.sellUsd))
    .slice(0, TOP_MARKETS);

  return {
    tradeCount: trades.length,
    buyUsd,
    sellUsd,
    avgTradeUsd: trades.length > 0 ? (buyUsd + sellUsd) / trades.length : 0,
    smallBuyShare: buyCount > 0 ? smallBuys / buyCount : null,
    priceBands,
    topMarkets,
    firstTs,
    lastTs,
  };
}
