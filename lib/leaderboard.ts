import { z } from "zod";
import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// The official trader leaderboard, read from Data API v2 (/v2/leaderboard).
//
// /v1/leaderboard is on the v1 retirement list ("Data API v1 is retired on
// October 24, 2026", https://docs.polymarket.com/migrate/data-api-v1-to-v2).
// On 2026-11-03 requests for its ALL and MONTH boards already failed with a
// client error while WEEK still answered, so the daily seed (WEEK + MONTH +
// ALL) had quietly shrunk to one board. Verified against the v2 reference and
// live on 2026-11-03:
//   - params: time_period day | week | month | all (lower case; `year` is
//     rejected), sort_by PNL | VOLUME (`VOL` is rejected), category (`overall`
//     when omitted; the six below all answer), limit (first page only, max
//     1000), cursor. `offset` is a 400, and a cursor pins the board it was
//     minted on, so every page re-sends the same filters (dataApiV2PageUrl);
//   - body { data, pagination }; rows { rank (a number now; ties share a rank),
//     user_id (the proxy wallet), pnl, volume, user_name, profile_image,
//     x_username, verified };
//   - `volume` is traded SHARES, never USD (v1's `vol` was USD);
//   - `pnl` on day / week / month is the MARKED equity change net of flows
//     (realized plus mark moves); on `all` it is the REALIZED-only lifetime
//     ledger, where v1's ALL board was mark-to-market like the others.
// Rows are mapped back to the v1 field names (proxyWallet, userName, vol) so the
// seeding code keeps reading one shape.
const LB_PATH = "/leaderboard";

// v2 serves up to 1000 rows a page (v1 clamped pages to 50), so the default
// 100-row board is one request. The page guard only bounds a misbehaving walk.
const PAGE_MAX = 1000;
const MAX_PAGES = 10;

// Callers keep v1's spellings; the maps below are the v2 values.
export type LeaderboardPeriod = "DAY" | "WEEK" | "MONTH" | "ALL";
export type LeaderboardOrder = "PNL" | "VOL";

const V2_PERIOD: Record<LeaderboardPeriod, string> = {
  DAY: "day",
  WEEK: "week",
  MONTH: "month",
  ALL: "all",
};
const V2_SORT: Record<LeaderboardOrder, string> = {
  PNL: "PNL",
  VOL: "VOLUME",
};

// Category boards are REAL segmented rankings (politics #1 ≈ $38k pnl vs the
// global #1 ≈ $8M the same week, measured on v1): they surface specialists the
// global boards structurally miss. NOTE: a category row's pnl/vol are
// category-scoped — a different basis from the global row's account-wide
// figures. All six answered on v2 (2026-11-03); v2 also has synthetic
// categories (`combos`, `esports`, both answering on day and week boards) that
// the seeding does not use. Only the /discovery big-winners view reads them.
export const LEADERBOARD_CATEGORIES = [
  "sports",
  "politics",
  "crypto",
  "culture",
  "tech",
  "finance",
] as const;
export type LeaderboardCategory = (typeof LEADERBOARD_CATEGORIES)[number];

const RowSchema = z.object({
  rank: z.union([z.string(), z.number()]).transform(Number),
  user_id: z.string(),
  user_name: z.string().nullish(),
  volume: z.number(),
  pnl: z.number(),
});

export interface LeaderboardRow {
  rank: number;
  proxyWallet: string; // lower-cased v2 `user_id`
  userName: string;
  vol: number; // v2 `volume`: traded SHARES (v1's `vol` was USD)
  pnl: number; // see the window semantics in the header
}

export async function fetchLeaderboard(opts: {
  period: LeaderboardPeriod;
  orderBy?: LeaderboardOrder;
  maxEntries?: number;
  category?: string;
  /**
   * Add a `_cb` cache-buster (one value for the whole walk, so every page still
   * re-sends identical params). A 2026-11-03 probe of
   * `/v2/biggest-winners?time_period=week&limit=3` got September rows while the
   * same board at limit=40 was current; the probe tool itself caches, so which
   * layer held the old page is not settled, and a never-seen URL gets past
   * either. Off by default, which leaves the daily pool seeding exactly as it
   * was.
   */
  cacheBust?: boolean;
  /**
   * The upstream meter's label (/manage counts calls per label). The /whales
   * board loop passes its own (lib/officialBoards.ts) so its calls show apart
   * from the daily seeding's and /discovery's.
   */
  label?: string;
}): Promise<LeaderboardRow[]> {
  const {
    period,
    orderBy = "PNL",
    maxEntries = 100,
    category,
    cacheBust = false,
    label = "fetchLeaderboard",
  } = opts;
  const filters = {
    time_period: V2_PERIOD[period],
    sort_by: V2_SORT[orderBy],
    category,
    _cb: cacheBust
      ? Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36)
      : undefined,
  };
  const out: LeaderboardRow[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES && out.length < maxEntries; page++) {
    const url = dataApiV2PageUrl(
      LB_PATH,
      filters,
      Math.min(maxEntries, PAGE_MAX),
      cursor,
    );
    // Transient Cloudflare 5xx are retried (shared backoff); if a page still
    // fails after retries, the collected prefix is returned instead of thrown
    // away — it holds the board's TOP ranks, and the daily seeding window
    // must not lose 100 wallets to one stubborn 502. Total first-page failure
    // still throws so callers can tell "no board" from "short board".
    let res: Response;
    try {
      res = await fetchWithRetry(url, {
        timeoutMs: 10_000,
        headers: { "User-Agent": "polymarket-whalewatch" },
        label,
      });
    } catch (e) {
      if (out.length === 0) throw e;
      console.warn(
        `[fetchLeaderboard] ${period} page ${page} failed after retries — returning ${out.length} collected rows:`,
        e,
      );
      break;
    }
    if (!res.ok) {
      if (out.length === 0) {
        throw new Error(`fetchLeaderboard ${period} ${res.status}`);
      }
      console.warn(
        `[fetchLeaderboard] ${period} page ${page} HTTP ${res.status} — returning ${out.length} collected rows`,
      );
      break;
    }
    const { rows, nextCursor } = readV2Page(await res.json());
    let fresh = 0;
    for (const row of rows) {
      const parsed = RowSchema.safeParse(row);
      if (!parsed.success) continue;
      const wallet = parsed.data.user_id.toLowerCase();
      if (seen.has(wallet)) continue;
      seen.add(wallet);
      out.push({
        rank: parsed.data.rank,
        proxyWallet: wallet,
        userName: parsed.data.user_name ?? "",
        vol: parsed.data.volume,
        pnl: parsed.data.pnl,
      });
      fresh++;
    }
    // Only a null cursor ends the walk (a short or empty page does not). A
    // cursor that does not move, or a page that re-serves only wallets already
    // seen, cannot make progress.
    if (nextCursor === null || nextCursor === cursor) break;
    if (rows.length > 0 && fresh === 0) break;
    cursor = nextCursor;
  }
  return out.slice(0, maxEntries);
}
