import { z } from "zod";
import type { WalletRecordLabel } from "./alert";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import {
  dataApiV2PageUrl,
  dataApiV2Url,
  positionRowToV1,
  readV2Page,
} from "./dataApiV2";

// Authoritative per-wallet net P/L — the exact figure Polymarket shows on a
// profile ("Profit/loss") — comes from the cumulative PnL series (see
// fetchUserPnl). It correctly NETS the held-to-zero losers that the closed
// list omits. One request, no page cap.

// Settled-record budget, in rows. CRITICAL (verified live 2026-07): the closed
// set is sorted by realized PnL DESCENDING, so the first rows hold a wallet's
// most PROFITABLE settled positions while its losses sit in the deep tail
// (e.g. offset 0 → +$2.07m, offset 4000 → −$1.3k). The old 400-row cap fed
// winRate/roi a winners-only slice for any high-volume wallet — inflating both.
// netPnl no longer depends on this (it comes from the PnL series, one
// request); winRate/roi still do. ~1000 settled positions covers the vast
// majority; beyond it the record is honestly flagged `truncated`.
// v1 (/closed-positions, /positions; retired, HTTP 410 since 2026-11-02) served
// 50 rows a page, so that budget cost up to 20 requests per list — enough to
// storm the old ~150 req/10s limit when the dashboard cold-loaded dozens of
// wallets. /v2/positions serves up to 1000 rows a page: the same budget is one
// request per list, and the record a wallet gets is unchanged.
const SETTLED_ROW_BUDGET = 1000;
const V2_PAGE_MAX = 1000;
// Guard: a server that clamps pages small, or serves empty pages with a
// cursor, still stops (20 × v1's 50-row page reached the same budget).
const MAX_PAGES = 20;

// A wallet that has traded at least this many DISTINCT markets (data-api
// /v2/user-stats `trades`, v1's /traded) is a high-frequency market-maker /
// bot, not a directional bettor.
// Calibrated live (2026-07): the top-PnL population splits cleanly — directional
// traders sit at 2..192 distinct markets, then a wide empty gap, then bots at
// 1077..136094. A win rate is both uncomputable (thousands of settled positions)
// and meaningless (they capture spread, not directional bets) for these, so we
// SKIP the settled-positions reads and label them instead. The
// wide gap makes false positives (a human at 1000+ markets) practically impossible.
// Exported for the admission gate's persistent-bot pre-filter (a cached bot
// verdict is durable — markets_traded only ever grows).
export const MARKET_MAKER_MIN_MARKETS = 1000;

/**
 * 钱包档案这只桶(限流路由名 "wallet-profile")的额度。档案页、自测、Discord /wallet 和
 * Telegram 钱包卡触发的都是同一个 getWalletStats 扇出(冷地址几十次上游调用),所以共用
 * 一只桶、一份额度:哪一处单独开桶,枚举者就能从那里绕开别处的上限。cost 3:一个冷档案
 * 顶几个批量钱包。
 */
export const WALLET_PROFILE_LIMITS = { perIp: 120, global: 400, cost: 3 };

// Single source of truth for the classification, used at compute time, on the
// PnL-API-only bot fast path, and on the SQLite cache read.
function isMarketMaker(marketsTraded: number | null): boolean {
  return marketsTraded != null && marketsTraded >= MARKET_MAKER_MIN_MARKETS;
}

// IMPORTANT unit note (verified live on v1): `totalBought` is SHARES, not USD —
// realizedPnl === totalBought * (curPrice - avgPrice) held exactly on real
// rows. Cost basis in USD is therefore totalBought * avgPrice. On v2 the same
// fields are `total_size` ("LIFETIME bought shares") and `avg_price`; v2's
// `realized_pnl` appears to be net of BUY fees (a fee-only loser shows
// realized_pnl = −entry_fees_usdc; undocumented), so on fee-bearing markets it
// can sit slightly below the v1 identity.
const ClosedPositionSchema = z.object({
  realizedPnl: z.number(),
  totalBought: z.number(),
  avgPrice: z.number(),
});
export type ClosedPosition = z.infer<typeof ClosedPositionSchema>;

// Settled-market track record for a wallet. winRate/roi are derived from
// the closed list (+ the survivorship patch); netPnl is the authoritative
// Polymarket net P/L from the PnL series (see fetchUserPnl), independent of the
// page cap.
export interface WalletStats {
  winRate: number | null; // wins / settledCount; null when nothing settled, truncated, or a market maker
  netPnl: number | null; // USD net P/L (realized + unrealized), Polymarket-profile figure; null when unknowable (see computeWalletStats)
  roi: number | null; // settled realizedPnl / settled cost basis; null when basis is 0, truncated, or a market maker
  settledCount: number;
  truncated: boolean; // hit the page cap — the record is incomplete, so winRate/roi are null (unreliable)
  marketsTraded: number | null; // distinct markets ever traded (data-api user-stats); high = automated operator
  isMarketMaker: boolean; // marketsTraded >= MARKET_MAKER_MIN_MARKETS — win rate skipped, wallet labeled
  // All-in P/L (`economic_pnl` from the same user-pnl read as netPnl): after
  // fees, plus rebates and rewards. DISPLAY ONLY — it sits beside the score,
  // never in it: the score, admission and alerts keep reading netPnl (kyd,
  // 2026-11-03: the score and economic_pnl coexist). Optional so records built
  // before it existed (fixtures, the cache before its first refresh) stay
  // valid; absent or null = unknown, never zero.
  economicPnl?: number | null;
  // Rebates, rewards, yield and referrals (`wallet_income`, same read): the part
  // of economicPnl that is not trading. DISPLAY ONLY, like economicPnl — it
  // only drives the 「靠返佣奖励」 tag (lib/walletTags.ts, round two U9).
  walletIncome?: number | null;
  // How much netPnl moved over the last 7 and 30 days (`trade_pnl` newest point
  // minus the point that many days back, same read; see pnlChangeOver). DISPLAY
  // ONLY: the /whales ranking shows them (Coinglass phase 3 ⑥, 2026-11-11); the
  // score, admission and alerts never read them. Absent or null = unknown.
  pnl7d?: number | null;
  pnl30d?: number | null;
}

// v1 /closed-positions → /v2/positions?status=CLOSED (exited positions; v2's
// default order for CLOSED is realized PnL descending, as v1's was — sent
// explicitly because the truncation logic below depends on it).
export async function fetchClosedPositions(
  wallet: string,
  opts: { maxRows?: number } = {},
): Promise<{ positions: ClosedPosition[]; truncated: boolean }> {
  const { maxRows = SETTLED_ROW_BUDGET } = opts;
  const positions: ClosedPosition[] = [];
  // Duplicate-page guard, same defensive posture as fetchLeaderboard's
  // wallet-level dedup: if the API ever re-serves rows we already collected
  // (deep offsets being silently clamped was a verified v1 behavior on the
  // leaderboard; a cursor that fails to advance would look the same), an
  // all-duplicate page means no forward progress — appending it would
  // double-count positions into the win rate. Fingerprints come from the RAW
  // rows (conditionId + asset): the parsed shape keeps only three numeric
  // fields, nowhere near unique.
  const seenFp = new Set<string>();
  let walked = 0;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = dataApiV2PageUrl(
      "/positions",
      {
        user: wallet,
        status: "CLOSED",
        sort_by: "REALIZED_PNL",
        sort_direction: "DESC",
      },
      Math.min(maxRows, V2_PAGE_MAX),
      cursor,
    );
    // Shared transient-5xx retry; a still-failing page throws as before (the
    // walletStats caller treats a throw as "uncached, retry next call").
    const res = await fetchWithRetry(url, {
      timeoutMs: 8000,
      headers: { "User-Agent": "polymarket-whalewatch" },
      label: "fetchClosedPositions",
    });
    if (!res.ok) throw new Error(`fetchClosedPositions ${res.status}`);
    const { rows, nextCursor } = readV2Page(await res.json());
    const raw = rows.map(positionRowToV1);
    let fresh = 0;
    const pageFps: string[] = [];
    for (const row of raw) {
      const r = row as Record<string, unknown> | null;
      const cid = r?.conditionId;
      const asset = r?.asset;
      // Rows without identity fields can't be fingerprinted — count them as
      // fresh so an upstream schema change can never falsely trip the guard.
      if (cid == null && asset == null) {
        fresh++;
        continue;
      }
      const fp = `${String(cid)}|${String(asset)}`;
      if (!seenFp.has(fp)) fresh++;
      pageFps.push(fp);
    }
    // An EMPTY page is not a duplicate page: v2 may serve one mid-walk with a
    // live cursor, and only next_cursor decides whether the walk is over.
    if (raw.length > 0 && fresh === 0) {
      // Entire page already seen: drop it (appending would double-count) and
      // stop as truncated — older positions exist but are unreachable.
      console.warn(
        `[fetchClosedPositions] ${wallet} page ${page} re-served already-seen positions — stopping, treating as truncated`,
      );
      return { positions, truncated: true };
    }
    for (const fp of pageFps) seenFp.add(fp);
    for (const row of raw) {
      const parsed = ClosedPositionSchema.safeParse(row);
      if (parsed.success) positions.push(parsed.data);
    }
    walked += raw.length;
    if (nextCursor === null) return { positions, truncated: false };
    // More settled positions exist past the budget (or the cursor is stuck):
    // the loss tail is out of reach, so the record is truncated.
    if (walked >= maxRows || nextCursor === cursor) {
      return { positions, truncated: true };
    }
    cursor = nextCursor;
  }
  // Page guard reached with the walk still open: older settled positions
  // exist but are not included.
  return { positions, truncated: true };
}

// A RESOLVED position still sitting in /positions. This is the survivorship-
// bias fix (verified live): a position held to ZERO never produces a closing
// transaction — there is nothing to redeem — so it NEVER appears in
// /closed-positions. Wallets that ride losers into the ground would otherwise
// show a fake 100% win rate (one live sample: "100% · +$56.6m" with 39
// resolved-to-zero losers worth -$1.46m parked in open positions).
// `redeemable: true` marks a resolved market (it is true for LOSERS too);
// curPrice tells the verdict (0 = lost, 1 = unredeemed win). On v2 these are
// `redeemable` and `current_price`; cashPnl is `unrealized_pnl`
// (= current_value − entry_cost_usdc, fee-exclusive like v1's) and
// initialValue is `entry_cost_usdc`.
const ResolvedOpenSchema = z.object({
  redeemable: z.boolean(),
  curPrice: z.number(),
  cashPnl: z.number(),
  initialValue: z.number(), // USD cost basis of the position
});
export type ResolvedOpenPosition = z.infer<typeof ResolvedOpenSchema>;

// Reads the same list v1 /positions served by default — status OPEN (the v2
// superset that still holds resolved-but-unredeemed rows), the 1-share floor,
// largest holdings first — so the budget, and with it which wallets come back
// `truncated`, is unchanged.
export async function fetchResolvedOpenPositions(
  wallet: string,
  opts: { maxRows?: number } = {},
): Promise<{ positions: ResolvedOpenPosition[]; truncated: boolean }> {
  const { maxRows = SETTLED_ROW_BUDGET } = opts;
  const positions: ResolvedOpenPosition[] = [];
  let walked = 0;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = dataApiV2PageUrl(
      "/positions",
      {
        user: wallet,
        status: "OPEN",
        filter_type: "TOKENS",
        filter_amount: 1,
        sort_by: "TOKENS",
        sort_direction: "DESC",
      },
      Math.min(maxRows, V2_PAGE_MAX),
      cursor,
    );
    // Same shared retry as fetchClosedPositions: both lists share the
    // 200 req/10s /v2/positions limit, and a 429 here would fail the record.
    const res = await fetchWithRetry(url, {
      timeoutMs: 8000,
      headers: { "User-Agent": "polymarket-whalewatch" },
      label: "fetchResolvedOpenPositions",
    });
    if (!res.ok) throw new Error(`fetchResolvedOpenPositions ${res.status}`);
    const { rows, nextCursor } = readV2Page(await res.json());
    for (const row of rows) {
      const parsed = ResolvedOpenSchema.safeParse(positionRowToV1(row));
      // Keep only DECIDED positions: resolved markets with a clear verdict.
      // Live (unresolved) positions and 50/50 pushes stay out of the record.
      if (
        parsed.success &&
        parsed.data.redeemable &&
        (parsed.data.curPrice < 0.5 || parsed.data.curPrice > 0.5)
      ) {
        positions.push(parsed.data);
      }
    }
    walked += rows.length;
    if (nextCursor === null) return { positions, truncated: false };
    if (walked >= maxRows || nextCursor === cursor) {
      return { positions, truncated: true };
    }
    cursor = nextCursor;
  }
  return { positions, truncated: true };
}

// Authoritative net P/L: the newest point of the wallet's cumulative PnL series
// on Data API v2 (/v2/user-pnl). Every point is cumulative through its own
// timestamp, so a 1-week window on a daily grid (~8 small points) still ends on
// the full-history total. The field is `trade_pnl`, which the v2 reference
// documents as "the compatibility chart series (`p` on the bare user-pnl
// route)" — the curve a profile page draws, and the `p` this function used to
// read from the legacy host user-pnl-api.polymarket.com.
//
// Why it moved (checked live 2026-11-03): the legacy host is undocumented, and
// fresh requests to it (a random parameter, so no cache can answer) now get a
// client error. Earlier probes had it serving series that ended on 2026-10-12,
// but those went through a probe tool that drops cache-busters and can serve
// cached copies, so when it really stopped is not known. On the dates both
// cover, v2's `trade_pnl` matched the legacy `p` (to the dollar on a $22.05m
// wallet, within $30 on a $408.6k one).
//
// `_cb` makes every request a URL nobody has asked for before. Probes of the
// plain URL came back stale (one wallet's series ended weeks early) while the
// same URL with a random parameter was current; the probe tool turned out to
// cache too, so which layer held the old copy is not settled. A never-seen URL
// gets past either. v2 ignores unknown params.
//
// The same points carry `economic_pnl` (after fees, plus rebates and rewards;
// identities in lib/walletPnl.ts) and `wallet_income` (the rebates, rewards,
// yield and referrals inside it). They come back beside `trade_pnl` at no extra
// request, for display only: the score and every gate keep `trade_pnl`.
//
// The window is one month (`interval=1m`) since 2026-11-11, one week before. The
// reference lists `max`, `all`, `1m`, `1w`, `1d`, `12h` and `6h` and calls the
// points "dense cumulative points on the requested grid, oldest first"; every
// point is cumulative through its own `timestamp` (epoch seconds), so the
// newest point, and with it the net P/L, the all-in P/L and the income, is the
// same whichever window is asked for. The longer window adds the 7- and 30-day
// changes the /whales ranking shows (pnlChangeOver), still one request a wallet:
// about 31 daily points instead of 8.
//
// A point's amount is `null` while its source is not covered yet ("never
// zero"), so for each field the newest numeric value wins. A field with none
// comes back null (for `tradePnl` the caller then falls back to the settled
// realized sum). Throws only on a non-transient HTTP failure (fetchWithRetry
// already retries transient 5xx); the caller catches that.
export interface UserPnlNow {
  tradePnl: number | null;
  economicPnl: number | null;
  walletIncome: number | null;
  /** `trade_pnl` change over the last 7 / 30 days; null = the series does not reach that far back. */
  pnl7d: number | null;
  pnl30d: number | null;
  /** Oldest and newest point timestamps (epoch seconds) of the series; null = no timed point. */
  oldestTs: number | null;
  newestTs: number | null;
  /** The month's cumulative `trade_pnl` points (see pnlCurveOf); null = fewer than two. */
  curve: PnlCurve | null;
}

/** The interval asked of /v2/user-pnl (see above). */
export const USER_PNL_INTERVAL = "1m";
/**
 * A window's base point may sit this far after its exact start when the series
 * begins there: a month-long series can start a few hours inside 30 days.
 */
export const PNL_WINDOW_SLACK_SEC = 36 * 3600;

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * How much the cumulative `trade_pnl` moved over the last `days` days: the
 * newest point minus the newest point at or before `days` days earlier. When
 * the series starts after that moment, its oldest point stands in if it lies
 * within PNL_WINDOW_SLACK_SEC of it; otherwise the change is unknown (null),
 * never the whole total. Points without a timestamp or an amount are skipped.
 */
export function pnlChangeOver(points: unknown[], days: number): number | null {
  const timed: { ts: number; v: number }[] = [];
  for (const raw of points) {
    const p = raw as Record<string, unknown> | null;
    if (finite(p?.timestamp) && finite(p?.trade_pnl)) {
      timed.push({ ts: p.timestamp, v: p.trade_pnl });
    }
  }
  if (timed.length < 2) return null;
  timed.sort((a, b) => a.ts - b.ts);
  const newest = timed[timed.length - 1];
  const target = newest.ts - days * 86_400;
  let base: { ts: number; v: number } | null = null;
  for (const p of timed) {
    if (p.ts <= target) base = p;
    else break;
  }
  if (base == null && timed[0].ts <= target + PNL_WINDOW_SLACK_SEC) {
    base = timed[0];
  }
  if (base == null || base.ts >= newest.ts) return null;
  return newest.v - base.v;
}

/**
 * The month window's cumulative `trade_pnl` as `[epoch seconds, whole dollars]`,
 * oldest first: the per-wallet 30-day sparkline on /whales (charting item V23,
 * 2026-11-14). DISPLAY ONLY, like pnl7d / pnl30d: cached in
 * `wallet_stats.pnl_curve` beside them and never read by the score, admission or
 * alerts. Points without a timestamp or an amount are skipped, a repeated
 * timestamp keeps its last point, and fewer than two points is null (no line).
 */
export type PnlCurve = [number, number][];

/** At most this many points are kept (the month window has about 31 daily ones). */
export const PNL_CURVE_MAX_POINTS = 40;

export function pnlCurveOf(points: unknown[]): PnlCurve | null {
  const byTs = new Map<number, number>();
  for (const raw of points) {
    const p = raw as Record<string, unknown> | null;
    if (finite(p?.timestamp) && finite(p?.trade_pnl)) {
      byTs.set(Math.floor(p.timestamp), Math.round(p.trade_pnl));
    }
  }
  if (byTs.size < 2) return null;
  const out = [...byTs.entries()].sort((a, b) => a[0] - b[0]);
  return out.slice(-PNL_CURVE_MAX_POINTS);
}

/** `wallet_stats.pnl_curve` text: JSON of the pairs; null stays NULL. */
export function encodePnlCurve(c: PnlCurve | null | undefined): string | null {
  return c && c.length >= 2 ? JSON.stringify(c) : null;
}

/** Reads `wallet_stats.pnl_curve` back; anything malformed is null (no line). */
export function decodePnlCurve(
  text: string | null | undefined,
): PnlCurve | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: PnlCurve = [];
  for (const p of raw) {
    if (!Array.isArray(p) || !finite(p[0]) || !finite(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  return out.length >= 2 ? out : null;
}

function timestampsOf(points: unknown[]): {
  oldestTs: number | null;
  newestTs: number | null;
} {
  let oldestTs: number | null = null;
  let newestTs: number | null = null;
  for (const raw of points) {
    const ts = (raw as Record<string, unknown> | null)?.timestamp;
    if (!finite(ts)) continue;
    if (oldestTs == null || ts < oldestTs) oldestTs = ts;
    if (newestTs == null || ts > newestTs) newestTs = ts;
  }
  return { oldestTs, newestTs };
}

export async function fetchUserPnl(wallet: string): Promise<UserPnlNow> {
  const cb =
    Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  const url = dataApiV2Url("/user-pnl", {
    user: wallet,
    interval: USER_PNL_INTERVAL,
    fidelity: "1d",
    _cb: cb,
  });
  const res = await fetchWithRetry(url, {
    timeoutMs: 8000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "fetchUserPnl",
  });
  if (!res.ok) throw new Error(`fetchUserPnl ${res.status}`);
  const raw = (await res.json()) as {
    data?: { points?: unknown } | null;
  } | null;
  const points = raw?.data?.points;
  if (!Array.isArray(points)) {
    return {
      tradePnl: null,
      economicPnl: null,
      walletIncome: null,
      pnl7d: null,
      pnl30d: null,
      oldestTs: null,
      newestTs: null,
      curve: null,
    };
  }
  return {
    tradePnl: newestNumber(points, "trade_pnl"),
    economicPnl: newestNumber(points, "economic_pnl"),
    walletIncome: incomeBesideEconomic(points),
    pnl7d: pnlChangeOver(points, 7),
    pnl30d: pnlChangeOver(points, 30),
    ...timestampsOf(points),
    curve: pnlCurveOf(points),
  };
}

function newestNumber(
  points: unknown[],
  field: "trade_pnl" | "economic_pnl",
): number | null {
  // Oldest first, per the reference.
  for (let i = points.length - 1; i >= 0; i--) {
    const v = (points[i] as Record<string, unknown> | null)?.[field];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

// wallet_income comes off the same point as economic_pnl (the newest point that
// carries an all-in figure), so the tag's share is never a ratio of two dates.
// That point not covering wallet_income yet means unknown, not an older value.
function incomeBesideEconomic(points: unknown[]): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i] as Record<string, unknown> | null;
    const e = p?.economic_pnl;
    if (typeof e === "number" && Number.isFinite(e)) {
      const v = p?.wallet_income;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }
  }
  return null;
}

// Distinct markets the wallet has EVER traded — the profile "预测" count. v1
// served it as /traded `{ traded }`; v2 as /v2/user-stats `data.trades` ("the
// distinct-market count", per the migration guide). One cheap request — used
// to classify high-frequency market makers (see MARKET_MAKER_MIN_MARKETS)
// BEFORE committing to the settled-positions read. Returns null when unknown
// (`data: null` is v2's "no such user"; a never-traded wallet reads 0) and the
// caller also turns a throw into null, so it degrades to the normal path.
export async function fetchMarketsTraded(
  wallet: string,
): Promise<number | null> {
  const url = dataApiV2Url("/user-stats", { user: wallet });
  const res = await fetchWithRetry(url, {
    timeoutMs: 8000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "fetchMarketsTraded",
  });
  if (!res.ok) throw new Error(`fetchMarketsTraded ${res.status}`);
  const raw = (await res.json()) as {
    data?: { trades?: unknown } | null;
  } | null;
  const n = raw?.data?.trades;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

// Pure aggregation. winRate/roi come from the settled positions; `netPnl` is the
// authoritative Polymarket net P/L (from fetchUserPnl), falling back to the
// settled realized sum only when the PnL API is unavailable AND the closed set
// is complete (see the return site — a truncated fallback would be inflated).
//  - closed positions (sold or redeemed): win = realizedPnl > 0
//  - resolved-but-unclosed positions: win = curPrice > 0.5 (1 = unredeemed win,
//    0 = held-to-zero loss); their cashPnl is final at resolution.
export function computeWalletStats(
  positions: ClosedPosition[],
  truncated: boolean,
  resolvedOpen: ResolvedOpenPosition[] = [],
  netPnl?: number | null,
  marketsTraded: number | null = null,
  economicPnl: number | null = null,
  walletIncome: number | null = null,
  pnl7d: number | null = null,
  pnl30d: number | null = null,
): WalletStats {
  let wins = 0;
  let settledRealized = 0; // realized gains over settled positions (roi numerator)
  let costBasis = 0;
  for (const p of positions) {
    if (p.realizedPnl > 0) wins++;
    settledRealized += p.realizedPnl;
    costBasis += p.totalBought * p.avgPrice;
  }
  for (const p of resolvedOpen) {
    if (p.curPrice > 0.5) wins++;
    settledRealized += p.cashPnl;
    costBasis += p.initialValue;
  }
  const settledCount = positions.length + resolvedOpen.length;
  // A TRUNCATED record is the top slice of /closed-positions, which is sorted by
  // realizedPnl DESC — a systematically WINNER-biased sample. Its winRate reads a
  // fake ~100% and its roi/settled-sum are inflated (verified live: a 15-day
  // market-maker with 6000+ settled positions, every fetched row profitable).
  // The true values are unrecoverable (the loss tail is unreachable and the
  // record can run to thousands of positions), so winRate/roi are null — an
  // honest "unknown" beats a wrong number. netPnl stays authoritative: it comes
  // from the PnL series and only falls back to the (inflated) settled sum when
  // COMPLETE.
  return {
    winRate: truncated ? null : settledCount > 0 ? wins / settledCount : null,
    netPnl: netPnl ?? (truncated ? null : settledRealized),
    roi: truncated ? null : costBasis > 0 ? settledRealized / costBasis : null,
    settledCount,
    truncated,
    marketsTraded,
    isMarketMaker: isMarketMaker(marketsTraded),
    // No fallback: the settled sum is neither after fees nor inclusive of
    // rebates, so an unknown all-in figure stays unknown.
    economicPnl,
    walletIncome,
    pnl7d,
    pnl30d,
  };
}

/**
 * What a fetch returns: the record plus the month's P/L curve, which goes to
 * `wallet_stats.pnl_curve` and nowhere else (getWalletStats drops it from what
 * it hands back, so no API response grows by it).
 */
export type FetchedWalletStats = WalletStats & { pnlCurve?: PnlCurve | null };

async function fetchWalletStats(wallet: string): Promise<FetchedWalletStats> {
  // Two cheap probes first: distinct markets (/v2/user-stats) to classify
  // market makers, and the authoritative net P/L (/v2/user-pnl).
  const [marketsTraded, pnlNow] = await Promise.all([
    fetchMarketsTraded(wallet).catch((e) => {
      console.warn(`[walletStats] user-stats fetch failed for ${wallet}:`, e);
      return null;
    }),
    // A PnL-API failure degrades to the settled realized sum (in
    // computeWalletStats) rather than failing the whole record.
    fetchUserPnl(wallet).catch((e) => {
      console.warn(`[walletStats] user-pnl fetch failed for ${wallet}:`, e);
      return null;
    }),
  ]);
  const netPnl = pnlNow?.tradePnl ?? null;
  const economicPnl = pnlNow?.economicPnl ?? null;
  const walletIncome = pnlNow?.walletIncome ?? null;
  const pnl7d = pnlNow?.pnl7d ?? null;
  const pnl30d = pnlNow?.pnl30d ?? null;
  const pnlCurve = pnlNow?.curve ?? null;

  // Market maker → its win rate is meaningless AND its settled record runs to
  // thousands of positions (it would come back truncated, winRate null, anyway);
  // skip the settled reads entirely (on v1 a ~20x request saving on exactly the
  // wallets that stress data-api's rate limit) and return a labeled,
  // win-rate-less record. netPnl stays authoritative.
  if (isMarketMaker(marketsTraded)) {
    return {
      winRate: null,
      netPnl,
      roi: null,
      settledCount: 0,
      truncated: false,
      marketsTraded,
      isMarketMaker: true,
      economicPnl,
      walletIncome,
      pnl7d,
      pnl30d,
      pnlCurve,
    };
  }

  // Normal wallet: derive the settled win rate / roi from its (small) position set.
  const [closed, open] = await Promise.all([
    fetchClosedPositions(wallet),
    fetchResolvedOpenPositions(wallet),
  ]);
  return {
    ...computeWalletStats(
      closed.positions,
      closed.truncated || open.truncated,
      open.positions,
      netPnl,
      marketsTraded,
      economicPnl,
      walletIncome,
      pnl7d,
      pnl30d,
    ),
    pnlCurve,
  };
}

const DEFAULT_TTL_SEC = 86_400; // track records move slowly; a day is fresh enough

/** getWalletStats 的缓存多久算新鲜（秒）：过了就重查。 */
export const WALLET_STATS_TTL_SEC = DEFAULT_TTL_SEC;

/**
 * 钱包在 wallet_stats 里的那一行，推送的资质段用（S4 聪明钱标签的场数；S14 名单外钱包的战绩行和
 * 做市嫌疑行）。只读库、不调上游、不管新旧；没有这一行、没有场数、读出错都是 null，那几行就不写。
 * 逐笔路径和合单消息共用这一个读法。
 */
export function readWalletRecordLabel(
  db: DB,
  wallet: string,
): WalletRecordLabel | null {
  try {
    const r = db
      .prepare(
        "SELECT win_rate, settled_count, truncated, markets_traded, realized_pnl FROM wallet_stats WHERE wallet = ?",
      )
      .get(wallet.toLowerCase()) as
      | {
          win_rate: number | null;
          settled_count: number | null;
          truncated: number | null;
          markets_traded: number | null;
          realized_pnl: number | null; // stores netPnl (trade_pnl)
        }
      | undefined;
    if (!r || r.settled_count == null) return null;
    return {
      winRate: r.win_rate,
      settledCount: r.settled_count,
      truncated: !!r.truncated,
      isMarketMaker: isMarketMaker(r.markets_traded),
      netPnl: r.realized_pnl,
      marketsTraded: r.markets_traded,
    };
  } catch (e) {
    console.warn(`[walletStats] wallet_stats read failed for ${wallet}:`, e);
    return null;
  }
}

/**
 * 这个钱包在 wallet_stats 里有没有 24 小时内查过的一行（getWalletStats 会直接用、不重查的那种）。
 * 读出错当作没有。
 */
export function hasFreshWalletStats(
  db: DB,
  wallet: string,
  nowSec: number,
  ttlSec: number = DEFAULT_TTL_SEC,
): boolean {
  try {
    const r = db
      .prepare("SELECT fetched_at FROM wallet_stats WHERE wallet = ?")
      .get(wallet.toLowerCase()) as { fetched_at: number | null } | undefined;
    return r?.fetched_at != null && nowSec - r.fetched_at < ttlSec;
  } catch {
    return false;
  }
}

// In-flight dedup across concurrent calls (same pattern as walletAge): a
// wallet page and the daily seed enriching the same cold wallet would each
// pull the settled-positions lists, with the loser's INSERT OR REPLACE
// overwriting the winner's for no gain. Keyed by lowercased wallet; entries
// drop once settled so failures retry next call.
const inFlightStats = new Map<string, Promise<FetchedWalletStats>>();

// Returns wallet(lowercased) -> WalletStats|null. SQLite-cached with a TTL
// (unlike wallet_age, a track record CHANGES as markets settle, so entries
// expire). Errors return null and stay uncached so the next call retries.
// Concurrent calls share one in-flight fetch per wallet. `fetcher`/`inFlight`
// are injectable for tests.
export async function getWalletStats(
  db: DB,
  wallets: string[],
  opts: {
    concurrency?: number;
    ttlSec?: number;
    fetcher?: (w: string) => Promise<FetchedWalletStats>;
    nowSec?: number;
    inFlight?: Map<string, Promise<FetchedWalletStats>>;
  } = {},
): Promise<Record<string, WalletStats | null>> {
  const {
    // 3 (not 4): each cold wallet now fans out to closed+open pagination + the
    // user-pnl call, so 4-wide over a dashboard's worth of cold wallets storms
    // data-api's ~150req/10s limit (429s → exhausted retries → null → "—").
    concurrency = 3,
    ttlSec = DEFAULT_TTL_SEC,
    fetcher = fetchWalletStats,
    nowSec = Math.floor(Date.now() / 1000),
    inFlight = inFlightStats,
  } = opts;
  const distinct = [...new Set(wallets.map((w) => w.toLowerCase()))];
  const sel = db.prepare(
    "SELECT win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, economic_pnl, wallet_income, pnl_7d, pnl_30d, fetched_at FROM wallet_stats WHERE wallet = ?",
  );
  const ins = db.prepare(
    `INSERT OR REPLACE INTO wallet_stats
       (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, economic_pnl, wallet_income, pnl_7d, pnl_30d, pnl_curve, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const result: Record<string, WalletStats | null> = {};
  const misses: string[] = [];
  for (const w of distinct) {
    const row = sel.get(w) as
      | {
          win_rate: number | null;
          realized_pnl: number | null; // stores netPnl, which can be null
          roi: number | null;
          settled_count: number;
          truncated: number;
          markets_traded: number | null;
          economic_pnl: number | null;
          wallet_income: number | null;
          pnl_7d: number | null;
          pnl_30d: number | null;
          fetched_at: number;
        }
      | undefined;
    if (row && nowSec - row.fetched_at < ttlSec) {
      result[w] = {
        winRate: row.win_rate,
        // Physical column stays `realized_pnl`; it now stores the net P/L.
        netPnl: row.realized_pnl,
        roi: row.roi,
        settledCount: row.settled_count,
        truncated: !!row.truncated,
        marketsTraded: row.markets_traded,
        isMarketMaker: isMarketMaker(row.markets_traded),
        // NULL on rows cached before the column existed: unknown until the
        // row's next refresh (the 24h TTL), not a reason to refetch early.
        economicPnl: row.economic_pnl,
        walletIncome: row.wallet_income,
        pnl7d: row.pnl_7d,
        pnl30d: row.pnl_30d,
      };
    } else {
      misses.push(w);
    }
  }
  const fetched = await mapLimit(misses, concurrency, async (w) => {
    let p = inFlight.get(w);
    if (!p) {
      p = fetcher(w);
      inFlight.set(w, p);
      // Settle-time cleanup; the leading catch keeps a rejected fetch from
      // surfacing as unhandled here (every awaiter handles it below).
      p.catch(() => {}).finally(() => inFlight.delete(w));
    }
    try {
      return await p;
    } catch (e) {
      console.warn(`[walletStats] fetch failed for ${w}:`, e);
      return null;
    }
  });
  misses.forEach((w, idx) => {
    const s = fetched[idx];
    if (s) {
      ins.run(
        w,
        s.winRate,
        s.netPnl, // → realized_pnl column
        s.roi,
        s.settledCount,
        s.truncated ? 1 : 0,
        s.marketsTraded,
        s.economicPnl ?? null,
        s.walletIncome ?? null,
        s.pnl7d ?? null,
        s.pnl30d ?? null,
        encodePnlCurve(s.pnlCurve),
        nowSec,
      );
    }
    // The curve is cached for /whales only; callers get the plain record.
    if (s) {
      const { pnlCurve: _curve, ...plain } = s;
      result[w] = plain;
    } else {
      result[w] = null;
    }
  });
  return result;
}
